// Os dados dos mapas (src/core/geo/*.json, uns 5 MB): abrem depois da tela, e quem precisa deles espera aqui. Ficam fora
// do código principal para o Diretor não abrir mais devagar por causa deles.
import { type GeoData, geoReady, setGeo } from '../core/geo/data';

let loading: Promise<void> | null = null;

export function loadGeo(): Promise<void> {
  if (geoReady()) return Promise.resolve();
  loading ??= Promise.all([import('../core/geo/mundo.json?raw'), import('../core/geo/brasil.json?raw'), import('../core/geo/cidades.json?raw')])
    .then(([mundo, brasil, cidades]) => setGeo({ mundo: JSON.parse(mundo.default), brasil: JSON.parse(brasil.default), cidades: JSON.parse(cidades.default) } as GeoData))
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}

/** Com o app já parado na tela: o primeiro mapa não espera. */
export function loadGeoSoon(): void {
  setTimeout(() => requestIdleCallback(() => void loadGeo().catch(() => undefined)), 4000);
}
