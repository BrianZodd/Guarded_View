import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import { Measure } from './ss3/Measure.tsx';
import '@fontsource-variable/inter';
import './styles.css';

// Routed here, not in ui/App.tsx: the measurement screen is a field instrument, not part of the app shell.
const measuring = new URLSearchParams(location.search).get('demo') === 'measure';
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    {measuring ? <Measure /> : <App />}
  </StrictMode>,
);
