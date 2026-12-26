import { generateImage } from '@/lib/ai/huggingface';

export async function generateIllustrationPrompt(args: {
  protagonistName: string;
  characterDescription: string;
  visualTraits: string;
  scene: string;
}) {
  // Do not send a real child's name or free-text character description to an external model.
  const safeScene = args.scene
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[dato omitido]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[dato omitido]')
    .replace(/https?:\/\/\S+/gi, '[enlace omitido]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  const style = args.visualTraits
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 250);

  return 'Children picture-book illustration. Main subject: fictional storybook protagonist, never a real or identifiable child. ' +
    (style ? 'Non-identifying art direction: ' + style + '. ' : '') +
    'Scene: ' + safeScene + '. Warm, friendly, imaginative, age-appropriate, no text, no logos, no frightening imagery, no photorealistic depiction of a real child.';
}

export async function generateIllustration(prompt: string) {
  return generateImage(prompt);
}
