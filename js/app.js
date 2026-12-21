import home from './views/home.js';
import body from './views/body.js';
import diary from './views/diary.js';
import training from './views/training.js';
import settings from './views/settings.js';
import { resumeJobs } from './jobs.js';

// Per aggiungere una sezione: crea js/views/<nome>.js che esporta
// { title, render(el) } e registrala qui.
const routes = [
  { path: 'home', icon: '🏠', label: 'Home', view: home },
  { path: 'corpo', icon: '📏', label: 'Corpo', view: body },
  { path: 'diario', icon: '🍽️', label: 'Diario', view: diary },
  { path: 'allenamento', icon: '🏋️', label: 'Allenamento', view: training },
  { path: 'impostazioni', icon: '⚙️', label: 'Impostazioni', view: settings },
];

const viewEl = document.getElementById('view');
const titleEl = document.getElementById('page-title');
const tabbar = document.getElementById('tabbar');

tabbar.innerHTML = routes
  .map(r => `<a href="#/${r.path}" data-path="${r.path}"><span class="ico">${r.icon}</span>${r.label}</a>`)
  .join('');

async function navigate() {
  const path = location.hash.replace(/^#\/?/, '') || 'home';
  const route = routes.find(r => r.path === path) || routes[0];
  titleEl.textContent = route.view.title;
  document.title = `${route.view.title} · Palestra`;
  tabbar.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.dataset.path === route.path));
  viewEl.innerHTML = '';
  try {
    await route.view.render(viewEl);
  } catch (e) {
    viewEl.innerHTML = `<div class="card msg err">Errore: ${e.message}</div>`;
  }
  window.scrollTo(0, 0);
}

// riprende i lavori AI rimasti a metà se il telefono aveva chiuso la pagina
resumeJobs();
window.addEventListener('hashchange', navigate);
navigate();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
// Chiede al browser di non cancellare i dati locali
navigator.storage?.persist?.();
