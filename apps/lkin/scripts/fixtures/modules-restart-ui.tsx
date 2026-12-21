import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '../../src/index.css';
import ModuleHost from '../../src/screens/ModuleHost';
import { useSectionsVersion, type InstalledModule } from '../../src/workspace/installedSections';
import { CONTRACT_VERSION, type ModuleManifest } from '../../modules/contract';

function makeInstalled(version: string): InstalledModule {
  const html = `<!doctype html><html><body style="font-family:sans-serif;padding:12px;">
    <div id="ver" data-frame-version="${version}">Версия расчёта: ${version}</div>
    <input id="calc-input" type="text" value="" placeholder="Черновик расчёта" />
  </body></html>`;
  const manifest: ModuleManifest = {
    id: 'restart-demo',
    name: 'Расчёт вентиляции (стенд)',
    version,
    author: 'ВЕЗА',
    contractVersion: CONTRACT_VERSION,
    ui: 'page',
    entries: ['start'],
    permissions: [],
    entryUrl: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
  } as unknown as ModuleManifest;
  return { manifest, version, channel: 'production', author: 'ВЕЗА' };
}

useSectionsVersion.getState().bump([makeInstalled('1.0.0')]);

function FixtureApp() {
  return (
    <div className="flex h-screen w-screen flex-col bg-[var(--flux-bg)] text-[var(--flux-text)]">
      <div className="flex items-center gap-2 border-b border-[var(--flux-line)] px-3 py-2">
        <button
          type="button"
          className="fx-btn fx-btn-sm"
          onClick={() => useSectionsVersion.getState().bump([makeInstalled('1.1.0')])}
        >
          Опубликовать 1.1.0
        </button>
      </div>
      <div className="flex-1 min-h-0">
        <MemoryRouter initialEntries={['/module/restart-demo']}>
          <ModuleHost />
        </MemoryRouter>
      </div>
    </div>
  );
}

const el = document.getElementById('root');
if (el) createRoot(el).render(<FixtureApp />);
