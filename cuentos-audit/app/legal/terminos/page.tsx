import { LegalDocument } from '../legal-document';
import { TERMS_VERSION, termsSections } from '@/lib/legal/policies';

export const metadata = { title: 'Términos y Condiciones | Cuentos Mágicos' };

export default function TermsPage() {
  return (
    <LegalDocument
      title="Términos y Condiciones"
      intro="Reglas de uso de Cuentos Mágicos, cuentas familiares, perfiles infantiles, contenido generado por IA, pagos y responsabilidades."
      version={TERMS_VERSION}
      sections={termsSections}
    />
  );
}
