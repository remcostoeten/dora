import type { ReactNode } from 'react'

import { ResourcesPageShell } from '@/components/resources-page-shell'
import { RecordingChoice } from '@/core/analytics/recording-choice'

const ISSUES_URL = 'https://github.com/remcostoeten/dora/issues'

type Props = {
    title: string
    children: ReactNode
}

function Section({ title, children }: Props) {
    return (
        <section>
            <h2 className="mb-4 font-pixel text-lg font-medium text-foreground">
                {title}
            </h2>
            <div className="space-y-4">{children}</div>
        </section>
    )
}

function List({ children }: { children: ReactNode }) {
    return <ul className="space-y-3">{children}</ul>
}

function Item({ children }: { children: ReactNode }) {
    return (
        <li className="relative pl-4 before:absolute before:left-0 before:top-[0.8em] before:h-1 before:w-1 before:-translate-y-1/2 before:rounded-full before:bg-line-strong">
            {children}
        </li>
    )
}

function Term({ children }: { children: ReactNode }) {
    return <strong className="font-medium text-foreground">{children}</strong>
}

export default function PrivacyView() {
    return (
        <ResourcesPageShell
            eyebrow="Privacy"
            title="Dora privacy"
            lead="What the Dora website, the browser demo and the desktop app record, what they store, and which services they contact."
        >
            <div className="max-w-2xl space-y-10 text-[15px] leading-relaxed text-muted-foreground">
                <Section title="The website and browser demo">
                    <p>
                        Three analytics tools record how doradb.app is used. The
                        first two run on every page. The third runs only in the
                        browser demo at doradb.app/app.
                    </p>
                    <List>
                        <Item>
                            <Term>PostHog</Term> records page views, errors and
                            clicks, including the text of what you click and
                            which download and demo links you use. Your browser
                            sends this to doradb.app, which passes it on to
                            PostHog in the US. PostHog sets a cookie and keeps a
                            random ID in your browser, so it can recognise the
                            same browser on a later visit.
                        </Item>
                        <Item>
                            <Term>Spoar</Term> records page views, page speed,
                            errors, links to other sites, file downloads and
                            signs that a visitor is a bot. It sets no cookie,
                            but it keeps a random ID in your browser's storage.
                            doradb.app passes this data on to
                            api.analytics.remcostoeten.nl, together with your IP
                            address and your browser's user agent.
                        </Item>
                        <Item>
                            <Term>The demo's own usage data</Term> goes to
                            ingestion.remcostoeten.nl. It has the same contents
                            as the desktop app's usage data, described below.
                        </Item>
                    </List>
                    <p>
                        On the website, but not in the browser demo, Spoar can
                        also record your visits so they can be played back:
                        clicks, scrolling, pointer movement and the layout. It
                        only does so if you choose Allow recording. Page text
                        and form fields are replaced with asterisks, and images
                        keep their address. Recordings are stored with
                        Cloudflare, only the people who run Dora can watch them
                        and they are not deleted automatically. Your choice is
                        remembered in your browser.
                    </p>
                    <RecordingChoice />
                    <p>
                        All three also record the page address, the page you
                        came from, and details such as your browser, language,
                        time zone and screen size.
                    </p>
                    <p>
                        To turn off all three, open the demo, go to Settings,
                        then Privacy, and turn off "Share anonymous usage data".
                        The choice covers the whole site in that browser until
                        you clear the site's data. The PostHog cookie and the
                        random IDs from PostHog and Spoar stay in your browser
                        until you clear them.
                    </p>
                    <p>
                        Spoar and the demo's own usage data also stop when your
                        browser sends Do Not Track. Spoar respects Global
                        Privacy Control too. PostHog does not check either
                        signal.
                    </p>
                </Section>

                <Section title="Data you enter in the demo">
                    <p>
                        The demo databases run inside your browser. Changes you
                        make to them stay in that browser until you reset the
                        demo or clear its site data. So do queries you save.
                    </p>
                    <p>
                        You can also open your own Neon database. Your browser
                        then connects directly to Neon, and Dora's servers never
                        receive the connection string or your data. The
                        connection string, including the password, is saved
                        encrypted in that browser so it still works after a
                        reload. Delete the connection to remove it. Anyone who
                        can use the same browser profile can open the
                        connection, so do not save one on a shared computer.
                    </p>
                    <p>
                        The web version refuses other databases and does not
                        save their details. Some parts of it can load files from
                        other services, which then see your IP address: jsDelivr
                        for the code editor and Google Fonts when you choose
                        another font.
                    </p>
                </Section>

                <Section title="Usage data from the desktop app">
                    <p>
                        Release builds of the desktop app send usage data to
                        ingestion.remcostoeten.nl by default. It contains:
                    </p>
                    <List>
                        <Item>
                            page views, page speed, scroll depth and time on
                            page
                        </Item>
                        <Item>
                            the page path, the referrer and the time of the
                            event
                        </Item>
                        <Item>
                            user agent, language, time zone, screen and window
                            size, and connection type
                        </Item>
                        <Item>
                            a random ID that stays the same between launches,
                            and a session ID
                        </Item>
                    </List>
                    <p>
                        Dora does not add queries, schema, connection details or
                        row data to it. To turn it off, go to Settings, then
                        Privacy, and turn off "Share anonymous usage data".
                    </p>
                    <p>
                        Crash reports stay on your computer. If you choose to
                        report a crash, Dora opens a GitHub issue that contains
                        only the app version and your operating system. You
                        decide what else to add.
                    </p>
                </Section>

                <Section title="What the desktop app stores on your computer">
                    <p>
                        Queries go from your computer to your database or your
                        database provider, not through doradb.app. Dora encrypts
                        these with AES-256-GCM before it stores them:
                    </p>
                    <List>
                        <Item>
                            connection details, including SSH passwords and the
                            path to your SSH key. Dora does not store the key
                            itself
                        </Item>
                        <Item>AI API keys and provider tokens</Item>
                        <Item>saved copies of your database schema</Item>
                    </List>
                    <p>
                        Dora keeps database passwords in your operating system's
                        keychain. A password that is not in the keychain is part
                        of the encrypted connection details. The encryption key
                        is in the keychain too. If there is no keychain, or if
                        keychain access fails, the key is stored as plain hex in
                        a file with owner-only permissions in Dora's config
                        folder.
                    </p>
                    <p>These are stored as plain text:</p>
                    <List>
                        <Item>
                            connection names, query and command history, saved
                            queries and open editor tabs
                        </Item>
                        <Item>AI chats, and AI token and cost totals</Item>
                        <Item>
                            some table and column names, column types and row
                            counts, so the last screen shows at once on launch
                        </Item>
                        <Item>
                            row values from up to 20 recently viewed tables. To
                            delete them and stop saving them, turn off "Remember
                            table contents" in Settings, then Privacy, or turn
                            on Privacy mode
                        </Item>
                        <Item>crash reports</Item>
                    </List>
                </Section>

                <Section title="What AI providers receive">
                    <p>
                        When you ask the AI something in the desktop app, Dora
                        sends this to the provider you chose:
                    </p>
                    <List>
                        <Item>the messages in that chat</Item>
                        <Item>
                            table and column names, data types, keys, indexes
                            and estimated row counts
                        </Item>
                        <Item>
                            the open view, the connection's internal ID, the
                            selected table and up to 6,000 characters from the
                            open editor
                        </Item>
                        <Item>
                            the query when you ask for an explanation, and the
                            query with its error message when you ask for a fix
                        </Item>
                    </List>
                    <p>
                        Dora does not attach query results. Row values can still
                        reach the provider when they are in your message, the
                        editor or an error message. Dora can also use an API key
                        from an environment variable, such as GROQ_API_KEY.
                    </p>
                    <p>
                        Access for coding agents is off by default. If you turn
                        it on, an agent can read up to 1,000 rows per query from
                        the connections you allow.
                    </p>
                </Section>

                <Section title="Other network requests from the desktop app">
                    <List>
                        <Item>
                            GitHub, to check for updates shortly after launch
                            and every six hours, and to download them. You can
                            turn off "Check automatically" in Settings, then
                            Maintenance.
                        </Item>
                        <Item>
                            Cloudflare, Neon, PlanetScale, PostHog, Supabase,
                            Turso, Vercel or Xata, when you connect an account
                            there.
                        </Item>
                        <Item>
                            ollama.com or get.tur.so, when you let Dora install
                            Ollama or the Turso command line tool.
                        </Item>
                    </List>
                    <p>
                        The one-click Supabase login goes through doradb.app.
                        The site requests the access tokens from Supabase and
                        passes them to the app on your computer. Each token
                        refresh goes through doradb.app too. The site's code
                        does not save the tokens. It tells PostHog that a login
                        or refresh took place, without the tokens.
                    </p>
                </Section>

                <Section title="Questions">
                    <p>
                        Ask in a{' '}
                        <a
                            className="border-b border-line-strong text-foreground transition-colors duration-150 hover:text-brand-200"
                            href={ISSUES_URL}
                            rel="noreferrer"
                            target="_blank"
                        >
                            GitHub issue
                        </a>
                        . Issues are public, so do not post passwords,
                        connection strings, API keys or data from your database
                        there.
                    </p>
                </Section>
            </div>
        </ResourcesPageShell>
    )
}
