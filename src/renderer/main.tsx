import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './editor-layout.css';
import './format-responsive.css';
import './chat-panel.css';
import './projects.css';
import { loadFonts } from './fonts';
import { loadGeoSoon } from './geo';

// As fontes embutidas carregam junto com a tela (a prévia parada e a exportação esperam por elas).
void loadFonts();
loadGeoSoon();

createRoot(document.getElementById('root')!).render(<App />);
