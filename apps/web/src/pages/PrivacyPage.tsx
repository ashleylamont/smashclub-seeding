import { PageHeader } from '../components/ui/PageHeader';
import './PrivacyPage.css';

export function PrivacyPage() {
  return (
    <article className="page privacy-page">
      <PageHeader
        title="Privacy"
        description="Smash Club organisers run Nemesis to manage tournaments and publish club rankings."
      />
      <section>
        <h2>What others can see</h2>
        <p>
          Your player tag, past aliases, team or company, characters, match results, ratings and
          crowd picks may appear on public pages or on stream. We keep event history so you can
          compare results over time. Organisers can import results from Challonge.
        </p>
        <p>
          Feedback posted to GitHub is public. Leave out email addresses, guest passes and other
          private details.
        </p>
      </section>
      <section>
        <h2>Accounts and scores</h2>
        <p>
          When you sign in, we use account details such as your email, display name and provider ID
          to recognise you and link your player profile. Organisers can check who submitted a score
          or used a guest pass to resolve mistakes. We don’t publish your sign-in email on the
          board.
        </p>
        <p>
          Cookies and browser storage keep you signed in and remember preferences, guest access and
          score drafts. Clearing site data can remove these and sign you out.
        </p>
      </section>
      <section>
        <h2>Profile claims and recaps</h2>
        <p>
          If you opt in to automated profile review, we send your account name, email, player tag
          and company to TypeSafe (Jev). A strong match can link the profile automatically. We keep
          the assessment with your claim. You can choose manual review instead. We also use TypeSafe
          to order published highlights in tournament recaps.
        </p>
      </section>
      <section>
        <h2>Diagnostics</h2>
        <p>
          We use technical logs and send filtered errors, connection events and performance timings
          to Sentry to keep Nemesis running. These can include a session ID, page category, app
          version and time. We don’t record session replays. Online services receive your IP address
          when you connect. Sentry processes diagnostics in the US. Other services, including
          TypeSafe, sign-in providers and GitHub, may also process data overseas.
        </p>
      </section>
      <section>
        <h2>Questions or corrections</h2>
        <p>
          Message a Smash Club organiser privately in the usual club chat or talk to one at an event
          to request access, a correction or deletion, or to make a privacy complaint. We’ll review
          the request and respond privately.
        </p>
      </section>
    </article>
  );
}
