import "./privacy.css";

export default function PrivacyPage() {
  return (
    <main className="privacy-page">
      <article className="privacy-card">
        <header className="privacy-header">
          <a href="/signin" aria-label="Whittaker Geo sign-in">
            <img src="/whittaker-geo-logo.svg" alt="Whittaker Geo" width="2101" height="360" />
          </a>
          <a className="btn ghost" href="/signin">← Back to sign in</a>
        </header>
        <p className="eyebrow">Whittaker Geoscience</p>
        <h1>Privacy policy</h1>
        <p>Whittaker Geoscience operates Whittaker Geo, an application for project economics and saved calculation scenarios. This notice describes how information is used when you sign in and use the application.</p>

        <h2>Account and sign-in information</h2>
        <p>When you sign in with Google, the application receives basic account information such as your email address, name, and profile picture. We use this information to authenticate you, identify your account, and display your profile. Whittaker Geo does not request access to your Gmail messages, Google Drive files, or contacts. Email-link sign-in uses the email address you provide.</p>

        <h2>Calculation and project information</h2>
        <p>The application processes the project names, model inputs, and other information you enter to calculate results and provide your workspace. Saved projects, calculation runs, results, and exports are associated with your account. Administrators can also upload calculation models.</p>
        <p>Unsaved drafts can be stored in your browser’s session storage so they can be restored after a page reload. Your preferred calculator view is stored on this device. When you request a calculation, inputs are sent to the calculation service to update results, even before you save a project.</p>

        <h2>How information is used</h2>
        <p>We use this information to provide sign-in, manage account access, perform calculations, save and retrieve your work, generate exports, and investigate service or security problems. Saved calculations are not published as public pages. Account ownership checks limit which saved projects a signed-in user can access.</p>

        <h2>Service providers</h2>
        <p>Google provides Google sign-in and may serve profile images and fonts. Render hosts the application and calculation engine. Neon stores accounts, saved calculations and private files in PostgreSQL. Resend delivers sign-in emails. Cloudflare provides DNS for our domain. These providers process the information needed for their roles. Service operators may access information when needed to operate, support, or secure the application.</p>
        <p>See the privacy information from <a href="https://policies.google.com/privacy">Google</a>, <a href="https://render.com/privacy">Render</a>, <a href="https://neon.com/privacy-policy">Neon</a>, <a href="https://resend.com/legal/privacy-policy">Resend</a>, and <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a>.</p>

        <h2>Browser storage and saved records</h2>
        <p>The application uses authentication cookies and browser storage to maintain sign-in and restore session drafts. Blocking or clearing that storage can sign you out or remove unsaved drafts.</p>
        <p>Saved calculations are kept until you delete them unless you enable automatic deletion in Account settings. You can choose a retention period in days, months, or years, measured from each calculation’s last saved edit. You can also delete all saved calculations and their associated run history and stored exports in Account settings. Deletion is permanent; review the confirmation before applying it. Contact us about account information, corrections, or requests to remove an account or its data.</p>

        <h2>Contact</h2>
        <p>For questions about this notice or your information in Whittaker Geo, contact Whittaker Geoscience at <a href="mailto:info@whittakergeo.com">info@whittakergeo.com</a>.</p>
      </article>
    </main>
  );
}
