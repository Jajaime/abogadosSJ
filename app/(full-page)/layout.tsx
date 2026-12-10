import type { Metadata } from 'next';
import AppConfig from '../../layout/AppConfig';
import React from 'react';
import { BRANDING } from '@/lib/config/branding';

interface SimpleLayoutProps {
    children: React.ReactNode;
}

export const metadata: Metadata = {
    title: BRANDING.browserTitle,
    description: BRANDING.applicationName,

};

export default function SimpleLayout({ children }: SimpleLayoutProps) {
    return (
        <React.Fragment>
            {children}
            <AppConfig simple />
        </React.Fragment>
    );
}
