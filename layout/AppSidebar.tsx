'use client';

import { useState } from 'react';
import { useAccountSession } from './context/sessioncontext';
import AppMenu from './AppMenu';
import AccountDialog from '@/app/(main)/mi-cuenta/AccountDialog';

const AppSidebar = () => {
    const [accountVisible, setAccountVisible] = useState(false);
    const { roles, name } = useAccountSession();
    const initials = name?.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('es-CL');

    return (
        <>
            <AppMenu roles={roles} />
            <button
                type="button"
                className="layout-sidebar-account"
                aria-haspopup="dialog"
                aria-expanded={accountVisible}
                onClick={() => setAccountVisible(true)}
            >
                <span className="layout-sidebar-account-avatar" aria-hidden="true">
                    {initials || <i className="pi pi-user" />}
                </span>
                <span className="layout-sidebar-account-text">
                    <span className="layout-sidebar-account-label">Mi cuenta</span>
                    {name && <span className="layout-sidebar-account-name">{name}</span>}
                </span>
            </button>
            <AccountDialog visible={accountVisible} onHide={() => setAccountVisible(false)} />
        </>
    );
};

export default AppSidebar;
