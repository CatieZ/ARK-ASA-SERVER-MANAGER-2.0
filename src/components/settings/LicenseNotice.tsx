import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';

const UPSTREAM_URL = 'https://github.com/sanjay-m6/ARK-ASA-SERVER-MANAGER-2.0';

// Keep the original MIT notice verbatim; it applies to this fork as well.
const MIT_LICENSE_TEXT = [
    'MIT License',
    '',
    'Copyright (c) 2024 Sanjay',
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'of this software and associated documentation files (the "Software"), to deal',
    'in the Software without restriction, including without limitation the rights',
    'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
    'copies of the Software, and to permit persons to whom the Software is',
    'furnished to do so, subject to the following conditions:',
    '',
    'The above copyright notice and this permission notice shall be included in all',
    'copies or substantial portions of the Software.',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
    'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
    'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
    'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
    'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
    'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
    'SOFTWARE.',
].join('\n');

export default function LicenseNotice() {
    const { t } = useTranslation();

    return (
        <section
            aria-label={t('settings.license.title', 'License & credits')}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--text-secondary)]"
        >
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        {t('settings.license.title', 'License & credits')}
                    </h2>
                    <p>
                        {t('settings.license.description', 'This fork is based on ARK ASA Server Manager 2.0 by Sanjay and is distributed under the MIT License.')}
                    </p>
                    <p>{t('settings.license.copyright', 'Original copyright © 2024 Sanjay')}</p>
                    <p className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--bg-deep)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                        {t('settings.license.translator', '简体中文汉化：无欲老道')}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => openUrl(UPSTREAM_URL)}
                    className="inline-flex shrink-0 items-center gap-1.5 cursor-pointer text-[var(--accent-text)] hover:underline"
                >
                    <span>{t('settings.license.upstream', 'Upstream project on GitHub')}</span>
                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
            </div>
            <details className="mt-3">
                <summary className="cursor-pointer select-none text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                    {t('settings.license.show', 'View MIT License')}
                </summary>
                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] p-3 text-[11px] leading-relaxed text-[var(--text-secondary)] select-text">
                    {MIT_LICENSE_TEXT}
                </pre>
            </details>
        </section>
    );
}
