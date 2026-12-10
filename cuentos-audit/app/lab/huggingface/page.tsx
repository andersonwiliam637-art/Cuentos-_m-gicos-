'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

type GeneratedStory = {
  title: string;
  story: string;
  learningObjective: string;
  comprehensionQuestion: string;
};

type TestResponse = {
  provider: string;
  model: string;
  persisted: false;
  story: GeneratedStory;
  metrics: {
    wordCount: number;
    targetWords: string;
    meetsWordTarget: boolean;
    usesAccountToken: boolean;
  };
  notice: string;
};

export default function HuggingFaceStoryLabPage() {
  const [age, setAge] = useState(7);
  const [protagonistName, setProtagonistName] = useState('Luma');
  const [interests, setInterests] = useState('naturaleza, amistad, aventuras');
  const [moralLesson, setMoralLesson] = useState('La importancia de ayudar y escuchar a los demás.');
  const [result, setResult] = useState<TestResponse | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setResult(null);

    try {
      const response = await fetch('/api/lab/huggingface/story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          age,
          protagonistName,
          interests: interests.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 4),
          moralLesson,
        }),
      });

      const payload = await response.json() as TestResponse | { error?: string };
      if (!response.ok) {
        setError('error' in payload && payload.error ? payload.error : 'No se pudo generar el cuento de prueba.');
        return;
      }
      setResult(payload as TestResponse);
    } catch {
      setError('No se pudo conectar con el laboratorio. Inténtalo otra vez.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card" style={{ width: 'min(920px, 100%)', maxWidth: 920 }}>
        <Link href="/dashboard" className="auth-back">← Volver al panel</Link>
        <div className="eyebrow">LABORATORIO EXPERIMENTAL · PREVIEW</div>
        <h1>Pruebas de cuentos con Hugging Face</h1>
        <p className="auth-intro">
          Este módulo utiliza temporalmente el Space público LFM3-1.7B en ZeroGPU.
          El resultado no se guarda en Neon ni se incorpora a la biblioteca.
        </p>

        <div style={{ padding: 14, border: '1px solid #dfc98c', borderRadius: 12, marginBottom: 22 }}>
          <strong>Solo para evaluación por adultos.</strong>
          <p style={{ margin: '6px 0 0' }}>
            No introduzcas nombres reales, datos personales ni información privada de menores.
            El modelo es experimental y cada cuento requiere revisión humana.
          </p>
        </div>

        <form className="auth-form" onSubmit={generate}>
          <label className="field">Nombre ficticio del protagonista
            <input value={protagonistName} onChange={(event) => setProtagonistName(event.target.value)} minLength={2} maxLength={40} required />
          </label>

          <label className="field">Edad lectora
            <select value={age} onChange={(event) => setAge(Number(event.target.value))}>
              {Array.from({ length: 9 }, (_, index) => index + 4).map((value) => (
                <option key={value} value={value}>{value} años</option>
              ))}
            </select>
          </label>

          <label className="field">Intereses ficticios (separados por comas)
            <input value={interests} onChange={(event) => setInterests(event.target.value)} maxLength={220} />
          </label>

          <label className="field">Aprendizaje o moraleja
            <input value={moralLesson} onChange={(event) => setMoralLesson(event.target.value)} maxLength={180} required />
          </label>

          <button className="button button-primary button-large form-submit" type="submit" disabled={pending}>
            {pending ? 'Generando en Hugging Face…' : 'Generar cuento de prueba'} <span aria-hidden="true">→</span>
          </button>
        </form>

        {error && <p className="auth-message" role="alert">{error}</p>}

        {result && (
          <section style={{ marginTop: 28 }}>
            <div className="eyebrow">RESULTADO EXPERIMENTAL</div>
            <h2>{result.story.title}</h2>
            <p style={{ opacity: 0.75 }}>
              {result.metrics.wordCount} palabras · objetivo {result.metrics.targetWords} · {result.model}
            </p>
            {!result.metrics.meetsWordTarget && (
              <p className="auth-message" role="status">
                El modelo no alcanzó la extensión solicitada. Lo registramos como una limitación de calidad de esta prueba.
              </p>
            )}
            <article className="experience-card" style={{ marginTop: 16 }}>
              <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{result.story.story}</p>
              <h3>Objetivo educativo</h3>
              <p>{result.story.learningObjective}</p>
              <h3>Pregunta de comprensión</h3>
              <p>{result.story.comprehensionQuestion}</p>
            </article>
            <p style={{ marginTop: 16, fontSize: 13, opacity: 0.7 }}>{result.notice}</p>
          </section>
        )}
      </section>
    </main>
  );
}
