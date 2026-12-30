import { pickQuality } from './config/quality';
import { Game } from './engine/Game';

const ui = document.getElementById('ui')!;
const game = new Game(document.getElementById('view') as HTMLCanvasElement, ui, pickQuality(location.search));
// Handle for the bench script and the browser console.
(window as unknown as { game: Game }).game = game;

game.start(import.meta.env.BASE_URL).catch((e) => {
  console.error(e);
  const p = document.createElement('p');
  p.style.cssText = 'position:fixed;inset:0;margin:0;display:grid;place-content:center;background:#1d2734';
  p.textContent = `The game could not start: ${e instanceof Error ? e.message : e}`;
  ui.append(p);
});
