import type { Metadata } from 'next';
import React from 'react';
import Layout from '../../layout/layout';
import { BRANDING } from '@/lib/config/branding';

interface AppLayoutProps {
    children: React.ReactNode;
}


export const metadata: Metadata = {
    title: BRANDING.browserTitle,
    description: BRANDING.applicationName,
    robots: { index: false, follow: false },
    openGraph: {
        type: 'website',
        title: BRANDING.browserTitle,
        url: 'https://www.ssycia.cl',
        description: BRANDING.applicationName,
        images: ['https://www.primefaces.org/static/social/sakai-react.png'],
        ttl: 604800
    },
    icons: {
        icon: '/favicon.ico'
    }
};


export const viewport = {
    width: 'device-width',
    initialScale: 1,
    maximumScale: 1,
    userScalable: false
  };

export default function AppLayout({ children }: AppLayoutProps) {
    return <Layout>{children}</Layout>;
}
