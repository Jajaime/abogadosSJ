

import React, { useContext } from 'react';
import { LayoutContext } from './context/layoutcontext';
import { BRANDING } from '@/lib/config/branding';

const AppFooter = () => {
    const { layoutConfig } = useContext(LayoutContext);

    return (
        <div className="layout-footer">
            {/* <img src={`/layout/images/logo-${layoutConfig.colorScheme === 'light' ? 'dark' : 'white'}.svg`} alt="Logo" height="20" className="mr-2" /> */}
            <span className="font-medium ml-2"><p>&copy; {new Date().getFullYear()} {BRANDING.copyrightHolder}. Todos los derechos reservados.</p></span>
        </div>
    );
};

export default AppFooter;
