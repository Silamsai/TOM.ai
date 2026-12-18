/**
 * Short phrases that control the app. The whole phrase must match, so a normal
 * sentence such as "show my tasks for today" still goes to the AI.
 */
const COMMANDS = [
  ['exit', /^((stop|end|exit|close|quit)( the)?( voice( mode)?| listening)?|good[ -]?bye|bye([ -]bye)?)$/],
  ['newChat', /^(start|open|create|begin)? ?(a )?new (chat|conversation)$/],
  ['tasks', /^(open|go to)( the| my)? (tasks?|to ?-?do)( list| page)?$/],
  ['settings', /^(open|go to)( the| my)? settings( page)?$/],
  ['images', /^(open|go to)( the)? image (generator|generation|page)$/],
  ['connect', /^(open|go to)( the| my)? (connect|connectors|connections|connected apps)( window| page)?$/],
];

/** @returns {string|null} the command's name, or null when the words are for the AI */
export const matchVoiceCommand = (text) => {
  const plain = text.toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(hey |ok |okay )?tom /, '')
    .replace(/^please | please$/g, '');
  return COMMANDS.find(([, pattern]) => pattern.test(plain))?.[0] || null;
};
