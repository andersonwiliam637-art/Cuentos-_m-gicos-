import { LegalDocument } from '../legal-document';
import { PRIVACY_VERSION, privacySections } from '@/lib/legal/policies';

export const metadata = { title: 'Aviso de Privacidad | Cuentos Mágicos' };

export default function PrivacyPage() {
  return (
    <LegalDocument
      title="Aviso de Privacidad"
      intro="Información sobre los datos de la persona adulta y los perfiles infantiles, las finalidades del tratamiento, los proveedores técnicos y los controles de privacidad."
      version={PRIVACY_VERSION}
      sections={privacySections}
    />
  );
}
