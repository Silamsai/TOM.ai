/**
 * conduct.js: spot rude/abusive messages aimed at the assistant and handle them well.
 *
 * Why this exists: with only a system-prompt rule, small models sometimes treat
 * "fuck you" as a topic ("Nice topic! Here's what you can learn..."), and the
 * RAG/memory context makes it worse. When a message is detected as abuse we
 * call the model with a short, focused prompt (no tools, no RAG) and fall back
 * to a canned reply if that fails.
 */

// Swearing or insults aimed at the assistant
const TARGETED_ABUSE = new RegExp([
  String.raw`\b(f+u+c+k+|fuk|fck|f\*+k|fk)\s*(you|u|ya|off|tom|this bot|this app)\b`,
  String.raw`\bscrew\s+(you|u|tom|this bot)\b`,
  String.raw`\b(you|u|tom)\s*('re|re|are|r|is)\s+(so |such |an? |really |fucking |fkin )*(stupid|idiot|dumb|useless|moron|trash|garbage|worthless|loser|bitch|asshole|pathetic|shit|crap)\b`,
  String.raw`\b(you|u)\s+(idiot|moron|bitch|asshole|loser|bastard)\b`,
  String.raw`\b(stfu|shut\s*up|go\s*to\s*hell|piss\s*off|go\s*die)\b`,
].join('|'), 'i');

// Strong profanity / insults, English plus common Hindi and Telugu slang (romanised)
const PROFANITY = /\b(f+u+c+k+\w*|fuk|fck|f\*+k|motherf\w*|sh[i1]t+(ty|s|head)?|bitch\w*|bastard|asshole|dickhead|wtf|idiot|moron|chutiy\w*|madarchod|bh?enchod|behenchod|gandu|harami|kamina|lavde|bsdk|bhosdi\w*|lanja\w*|dengey|dengu|puka|modda)\b/i;

/** True when the message is mostly abuse rather than a real request. */
const isAbusive = (text) => {
  const msg = String(text || '').toLowerCase().trim();
  if (!msg) return false;
  if (TARGETED_ABUSE.test(msg)) return true;
  const words = msg.split(/\s+/).filter(Boolean);
  return PROFANITY.test(msg) && words.length <= 4;
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Canned replies, used if the model call fails. `streak` = abusive messages in a row. */
const fallbackAbuseReply = (streak = 1) => {
  if (streak >= 3) return `I'm here whenever you want help with something.`;
  if (streak === 2) {
    return pick([
      `Got it, you're annoyed. Tell me what went wrong and I'll do my best to fix it.`,
      `I hear you. What can I do to actually help?`,
    ]);
  }
  return pick([
    `Sounds like you're frustrated. Did I get something wrong? Tell me what you need and I'll sort it out.`,
    `Okay, I probably missed the mark there. What were you trying to do? I'll help.`,
    `Rough moment? I'm still here to help. What do you need?`,
  ]);
};

/**
 * System prompt for replying to an abusive message.
 * @param {{ name?: string, lastAssistantReply?: string, streak?: number }} ctx
 */
const abuseSystemPrompt = ({ name, lastAssistantReply, streak = 1 }) => `You are TOM.AI, a calm, friendly assistant${name ? ` talking with ${name}` : ''}.
The user's latest message is rude or abusive toward you. Write the reply.

Rules:
- 1 or 2 short sentences. Plain text: no lists, headings, emojis or suggestions.
- Stay calm and kind, a bit human. Don't lecture, moralise, act hurt, or say "I'm just an AI".
- NEVER praise the message or treat it as a topic or question ("nice topic", "great question", "interesting"). NEVER explain what the words mean.
- Never swear back, insult them, or repeat their words.
- Acknowledge they seem frustrated and offer to help.${lastAssistantReply ? `
- Your previous reply in this chat is below. If it plausibly caused the frustration (wrong, unhelpful, too long, off-topic), briefly own it and offer to fix it.` : ''}
- Reply in the same language and script the user wrote in (English, Hinglish, Hindi, Telugu...).
${streak >= 3 ? '- They have been abusive several times in a row: keep it to ONE short, neutral sentence, e.g. "I\'m here whenever you want help with something."' : streak === 2 ? '- This is the second rude message in a row: keep it shorter and simply ask what they need.' : ''}

Good replies:
"Sounds like you're frustrated. Did I get something wrong? Tell me and I'll fix it."
"Fair, that last answer wasn't helpful. What do you actually need?"
"Rough day? I'm still here if you want help with something."${lastAssistantReply ? `

Your previous reply (for context only):
"""${String(lastAssistantReply).slice(0, 600)}"""` : ''}`;

module.exports = { isAbusive, fallbackAbuseReply, abuseSystemPrompt };
