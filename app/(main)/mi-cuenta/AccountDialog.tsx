'use client';

import { useId, useState } from 'react';
import { Dialog } from 'primereact/dialog';
import PasswordForm from './PasswordForm';
import ProfileForm from './ProfileForm';
import styles from './AccountDialog.module.scss';

const sections = [
  { key: 'profile', label: 'Perfil', icon: 'pi pi-user', Form: ProfileForm },
  { key: 'security', label: 'Seguridad', icon: 'pi pi-shield', Form: PasswordForm },
] as const;

type AccountSection = (typeof sections)[number]['key'];

export default function AccountDialog({ visible, onHide }: { visible: boolean; onHide: () => void }) {
  const id = useId();
  const [section, setSection] = useState<AccountSection>('profile');

  return (
    <Dialog
      header="Mi cuenta"
      visible={visible}
      modal
      blockScroll
      draggable={false}
      resizable={false}
      closeOnEscape
      pt={{
        header: { className: styles.header },
        closeButton: { className: styles.closeButton, 'aria-label': 'Cerrar Mi cuenta' },
      }}
      className={styles.dialog}
      contentStyle={{ padding: 0 }}
      onHide={() => {
        setSection('profile');
        onHide();
      }}
    >
      <div className={styles.grid}>
        <nav className={styles.navigation} aria-label="Secciones de Mi cuenta">
          {sections.map(({ key, label, icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={section === key}
              aria-controls={`${id}-${key}`}
              onClick={() => setSection(key)}
            >
              <i className={icon} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        {sections.map(({ key, label, Form }) => (
          <section
            key={key}
            id={`${id}-${key}`}
            aria-labelledby={`${id}-${key}-title`}
            className={styles.section}
            hidden={section !== key}
          >
            <h2 id={`${id}-${key}-title`}>{label}</h2>
            <Form />
          </section>
        ))}
      </div>
    </Dialog>
  );
}
