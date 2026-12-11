'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAccountSession } from './context/sessioncontext';
import AppMenu from './AppMenu';

const accountPath = '/mi-cuenta';

const AppSidebar = ({ onAccountNavigate }: { onAccountNavigate: () => void }) => {
    const pathname = usePathname();
    const { roles, name } = useAccountSession();
    const initials = name?.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('es-CL');

    return (
        <>
            <AppMenu roles={roles} />
            <Link
                href={accountPath}
                className="layout-sidebar-account"
                aria-current={pathname === accountPath ? 'page' : undefined}
                onNavigate={onAccountNavigate}
            >
                <span className="layout-sidebar-account-avatar" aria-hidden="true">
                    {initials || <i className="pi pi-user" />}
                </span>
                <span className="layout-sidebar-account-text">
                    <span className="layout-sidebar-account-label">Mi cuenta</span>
                    {name && <span className="layout-sidebar-account-name">{name}</span>}
                </span>
            </Link>
        </>
    );
};

export default AppSidebar;
