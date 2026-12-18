import React from 'react';
import { RiOpenaiFill } from 'react-icons/ri';
import { SiClaude, SiQwen, SiMeta, SiGooglegemini, SiDeepseek, SiMistralai, SiMoonshotai } from 'react-icons/si';

/* Who made the model, matched on its id (the host, e.g. Groq, doesn't matter) */
const BRANDS = [
  { match: /gpt|openai|^o\d/i, Icon: RiOpenaiFill, scale: 1.15 }, // black/white logo: follows the text color
  { match: /claude|anthropic/i, Icon: SiClaude, color: '#D97757' },
  { match: /qwen/i, Icon: SiQwen, color: '#7C6CF5' },
  { match: /llama|meta/i, Icon: SiMeta, color: '#0A84FF' },
  { match: /gemini|gemma|google/i, Icon: SiGooglegemini, color: '#5B8DEF' },
  { match: /deepseek/i, Icon: SiDeepseek, color: '#5B7BFE' },
  { match: /mistral|mixtral/i, Icon: SiMistralai, color: '#FA520F' },
  { match: /kimi|moonshot/i, Icon: SiMoonshotai },
];

/** Brand logo for a model id, or null if the maker isn't known. */
export const getModelLogo = (modelId, size = 14) => {
  const brand = BRANDS.find((b) => b.match.test(String(modelId || '')));
  if (!brand) return null;
  const { Icon, color, scale = 1 } = brand;
  return <Icon size={Math.round(size * scale)} color={color} style={{ flexShrink: 0 }} aria-hidden="true" />;
};
