/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import {GoogleGenAI} from '@google/genai';
import OpenAI from 'openai';
import {ChatState, marked, Playground} from './playground';

const SYSTEM_INSTRUCTIONS = `you're an extremely proficient creative coding agent, and can code effects, games, generative art.
write javascript code assuming it's in a live p5js environment.
return the code block.
you can include a short paragraph explaining your reasoning and the result in human readable form.
there can be no external dependencies: all functions must be in the returned code.
make extra sure that all functions are either declared in the code or part of p5js.
the user can modify the code, go along with the user's changes.`;

const EMPTY_CODE = `function setup() {
  // Setup code goes here.
  createCanvas(windowWidth, windowHeight);
}

function draw() {
  // Frame drawing code goes here.
  background(175);
}`;

/* make a simple animation of the background color */
const STARTUP_CODE = `function setup() {
  createCanvas(windowWidth, windowHeight);
  // Set color mode to HSB (Hue, Saturation, Brightness)
  // Hue ranges from 0 to 360, Saturation and Brightness from 0 to 100
  colorMode(HSB, 360, 100, 100);
}

function draw() {
  // Calculate a hue value that changes over time
  // Use frameCount, which increments each frame
  // Multiply by a small number to slow down the color change
  // Use the modulo operator (%) to wrap the hue value around 360
  let hue = (frameCount * 0.5) % 360;

  // Set the background color using the calculated hue
  // Keep saturation and brightness high for vivid colors
  background(hue, 90, 90);
}

// Optional: Resize the canvas if the browser window size changes
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}`;

const EXAMPLE_PROMPTS = [
  'make an arcade game',
  'make a bouncing yellow ball within a square, make sure to handle collision detection properly. make the square slowly rotate. make sure ball stays within the square',
  'make a smoke simulation made of puffy trails of smoke over a green landscape',
  'create a game where a space ship shoots asteroids flying around me in space',
];

const ai = new GoogleGenAI({
  apiKey: globalThis.process.env.API_KEY,
  apiVersion: 'v1alpha',
});

const openrouter = new OpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: import.meta.env.VITE_OPENROUTER_API_KEY,
  defaultHeaders: {
    'HTTP-Referer': 'http://localhost:5173/',
    'X-Title': 'p5.js Playground',
  },
  dangerouslyAllowBrowser: true,
});

let selectedModel = 'gemini-2.5-flash';

function createAiChat() {
  return ai.chats.create({
    model: 'gemini-2.5-flash',
    config: {
      systemInstruction: SYSTEM_INSTRUCTIONS,
      thinkingConfig: {
        includeThoughts: true,
      },
    },
  });
}

let aiChat = createAiChat();

function getCode(text: string) {
  const startMark = '```javascript';
  const codeStart = text.indexOf(startMark);
  let codeEnd = text.lastIndexOf('```');

  if (codeStart > -1) {
    if (codeEnd < 0) {
      // If no end marker is found, use the entire remaining text
      return text.substring(codeStart + startMark.length);
    }
    return text.substring(codeStart + startMark.length, codeEnd);
  }
  return '';
}

document.addEventListener('DOMContentLoaded', async () => {
  const rootElement = document.querySelector('#root')! as HTMLElement;

  const playground = new Playground();
  rootElement.appendChild(playground);

  playground.modelSelectionHandler = (model: string) => {
    selectedModel = model;
    // Potentially reset chat history or AI session when model changes
    if (selectedModel === 'gemini-2.5-flash') {
      aiChat = createAiChat();
    }
  };

  playground.sendMessageHandler = async (
    input: string,
    role: string,
    code: string,
    codeHasChanged: boolean,
  ) => {
    console.log(
      'sendMessageHandler',
      input,
      role,
      code,
      'codeHasChanged:',
      codeHasChanged,
    );

    const {thinking, text} = playground.addMessage('assistant', '');
    const messages: {role: string, content: string}[] = [];

    if (role.toUpperCase() === 'USER' && codeHasChanged) {
      messages.push({
        role: 'user',
        content: 'I have updated the code: ```javascript\n' + code + '\n```',
      });
    }

    if (role.toUpperCase() === 'SYSTEM') {
      messages.push({
        role: 'user',
        content: `Interpreter reported: ${input}. Is it possible to improve that?`,
      });
    } else {
      messages.push({
        role: 'user',
        content: input,
      });
    }

    playground.setChatState(ChatState.GENERATING);

    text.innerHTML = '...';

    let newCode = '';
    let thought = '';

    try {
      if (selectedModel === 'gemini-2.5-flash') {
        const geminiMessages = messages.map((m) => ({
          role: m.role,
          text: m.content,
        }));

        const res = await aiChat.sendMessageStream({message: geminiMessages});

        for await (const chunk of res) {
          for (const candidate of chunk.candidates ?? []) {
            if (candidate.content && candidate.content.parts) {
              for (const part of candidate.content.parts) {
                if (part.thought) {
                  playground.setChatState(ChatState.THINKING);
                  thought += part.text;
                  thinking.innerHTML = await marked.parse(thought);
                  if (thinking.parentElement) {
                    thinking.parentElement.classList.remove('hidden');
                  }
                } else if (part.text) {
                  playground.setChatState(ChatState.CODING);
                  newCode += part.text;
                  const p5Code = getCode(newCode);

                  // Remove the code block, it is available in the Code tab
                  const explanation = newCode.replace(
                    '```javascript' + p5Code + '```',
                    '',
                  );

                  text.innerHTML = await marked.parse(explanation);
                }
                playground.scrollToTheEnd();
              }
            }
          }
        }
      } else {
        // Handle OpenRouter models
        const completion = await openrouter.chat.completions.create({
          model: selectedModel,
          messages: [{role: 'system', content: SYSTEM_INSTRUCTIONS}, ...messages],
        });

        if (completion.choices[0].message.content) {
            newCode = completion.choices[0].message.content;
            const p5Code = getCode(newCode);

            const explanation = newCode.replace(
                '```javascript' + p5Code + '```',
                '',
            );

            text.innerHTML = await marked.parse(explanation);

            if (p5Code.trim().length > 0) {
                playground.setCode(p5Code);
            } else {
                playground.addMessage('SYSTEM', 'There is no new code update.');
            }
        }
      }
    } catch (error: unknown) {
      // Handle GoogleGenAI.ClientError
      console.error('GenAI SDK Error:', error);
      let message = 'An error occurred';

      if (error instanceof Error) {
        message = error.message;
        const splitPos = error.message.indexOf('{');
        if (splitPos > -1) {
          const msgJson = error.message.substring(splitPos);
          try {
            const sdkError = JSON.parse(msgJson);
            if (sdkError.error) {
              message = sdkError.error.message;
              message = await marked.parse(message);
            }
          } catch (parseError) {
            console.error('Unable to parse the error message:', parseError);
          }
        }
      }

      const {text} = playground.addMessage('error', '');
      text.innerHTML = message;
    }

    // close thinking block
    if (thinking.parentElement) {
      thinking.parentElement.removeAttribute('open');
    }

    // If the answer was just code
    if (text.innerHTML.trim().length === 0) {
      text.innerHTML = 'Done';
    }

    const p5Code = getCode(newCode);
    if (p5Code.trim().length > 0) {
      playground.setCode(p5Code);
    } else {
      playground.addMessage('SYSTEM', 'There is no new code update.');
    }
    playground.setChatState(ChatState.IDLE);
  };

  playground.resetHandler = async () => {
    if (selectedModel === 'gemini-2.5-flash') {
      aiChat = createAiChat();
    }
  };

  playground.setDefaultCode(EMPTY_CODE);
  playground.addMessage(
    'USER',
    'make a simple animation of the background color',
  );
  playground.addMessage('ASSISTANT', 'Here you go!');
  playground.setCode(STARTUP_CODE);
  playground.setInputField(
    'Start from scratch and ' +
      EXAMPLE_PROMPTS[Math.floor(Math.random() * EXAMPLE_PROMPTS.length)],
  );
});
