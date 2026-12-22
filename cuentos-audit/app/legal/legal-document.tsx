import Link from 'next/link';

type Section = { title: string; paragraphs: string[] };

export function LegalDocument({
  title, intro, version, sections,
}: {
  title: string; intro: string; version: string; sections: Section[];
}) {
  return (
    <main className="legal-shell">
      <article className="legal-document">
        <Link href="/" className="brand-lockup legal-brand">
          <span className="brand-mark">✦</span>
          <span><strong>Cuentos Mágicos</strong><small>INFORMACIÓN LEGAL</small></span>
        </Link>
        <div className="eyebrow">DOCUMENTO PARA PERSONAS ADULTAS</div>
        <h1>{title}</h1>
        <p className="legal-lede">{intro}</p>
        <p className="legal-version">Versión {version} · Vigente desde el 22 de diciembre de 2026</p>
        <div className="legal-draft-warning">
          <strong>Información del operador pendiente de completar</strong>
          <p>Antes de la apertura comercial deben publicarse la identidad legal del titular, NIT, domicilio y un correo operativo de privacidad y soporte. Esta versión no sustituye la validación de un abogado en Guatemala.</p>
        </div>
        {sections.map((section) => (
          <section className="legal-section" key={section.title}>
            <h2>{section.title}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </section>
        ))}
        <footer className="legal-footer">
          <Link href="/legal/terminos">Términos y Condiciones</Link>
          <Link href="/legal/privacidad">Aviso de Privacidad</Link>
          <Link href="/">Volver a Cuentos Mágicos</Link>
        </footer>
      </article>
    </main>
  );
}
