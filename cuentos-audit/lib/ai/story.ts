import type { CreateStoryInput } from '@/lib/validation/story';
import { generateStructuredResponse } from '@/lib/ai/huggingface';
import { sanitizeExternalPromptText } from '@/lib/ai/pii';

function ageBand(age: number) {
  if (age <= 5) return '4 a 5 años';
  if (age <= 8) return '6 a 8 años';
  return '9 a 12 años';
}

function buildPrompt(input: CreateStoryInput) {
  // The real child nickname is deliberately not sent to the model.
  return [
    'Crea un cuento infantil original para un personaje ficticio llamado Alex.',
    'Banda de edad: ' + ageBand(input.age) + '.',
    'Intereses generales: ' + input.interests.slice(0, 5).map((item) => sanitizeExternalPromptText(item, 100)).join(', ') + '.',
    'Lección educativa: ' + sanitizeExternalPromptText(input.moralLesson, 300) + '.',
    'Requisitos:',
    '- 400 a 650 palabras.',
    '- Lenguaje apropiado para la banda de edad.',
    '- Principio, desarrollo y desenlace claros.',
    '- Integrar un pequeño aprendizaje de forma natural.',
    '- No pedir datos personales al niño.',
    '- No incluir violencia gráfica, sexualidad, terror intenso, autolesiones ni instrucciones peligrosas.',
    '- No presentar al niño como interlocutor privado de la IA.',
    '- Terminar con una pregunta sencilla de comprensión para conversar con el adulto.',
    '- Devuelve únicamente JSON con title, story, learningObjective y comprehensionQuestion.',
  ].join('\n');
}

export async function generateStory(input: CreateStoryInput) {
  const parsed = await generateStructuredResponse({
    system: 'Eres un autor infantil especializado en aprendizaje seguro, inclusivo y apropiado para la edad. No inventes datos personales.',
    prompt: buildPrompt(input),
    maxTokens: 2400,
    temperature: 0.7,
  });

  if (typeof parsed.title !== 'string' || typeof parsed.story !== 'string') {
    throw new Error('HF_INVALID_STORY_RESPONSE');
  }

  // The family-selected display name is reinserted locally, after model generation.
  const localizeName = (value: string) => value.replace(/\bAlex\b/g, input.protagonistName);
  return {
    title: localizeName(parsed.title.trim()).slice(0, 120),
    story: localizeName(parsed.story.trim()),
    learningObjective: String(parsed.learningObjective ?? '').trim().slice(0, 500),
    comprehensionQuestion: String(parsed.comprehensionQuestion ?? '').trim().slice(0, 500),
  };
}
