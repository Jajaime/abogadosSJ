import ProfileForm from './ProfileForm';

export default function MiCuentaPage() {
    return (
        <div className="card">
            <h1>Mi cuenta</h1>
            <section aria-labelledby="cuenta-perfil">
                <h2 id="cuenta-perfil">Perfil</h2>
                <ProfileForm />
            </section>
            <section aria-labelledby="cuenta-seguridad">
                <h2 id="cuenta-seguridad">Seguridad</h2>
                <p>El cambio de contraseña estará disponible en una etapa posterior.</p>
            </section>
        </div>
    );
}
