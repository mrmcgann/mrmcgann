import { firstWrong } from './first-wrong';

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('a form that is sent back', () => {
  let box: HTMLElement;
  // (what it gives back stops it: the tests after these are on the same page)
  beforeAll(() => firstWrong(document));
  beforeEach(() => {
    box = document.createElement('div');
    box.innerHTML = '<form><input name="a" /><input name="b" /><input name="c" /><button>Send</button></form><input name="other" />';
    document.body.append(box);
    box.querySelector('form')!.addEventListener('submit', (e) => e.preventDefault());
  });
  afterEach(() => box.remove());
  const field = (n: string) => box.querySelector<HTMLInputElement>(`[name=${n}]`)!;
  const send = () => { box.querySelector('button')!.focus(); box.querySelector('form')!.requestSubmit(); };
  const wrong = (...n: string[]) => n.forEach((x) => field(x).setAttribute('aria-invalid', 'true'));

  it('takes the keyboard to the first field that needs changing', async () => {
    send();
    await wait(20);
    wrong('c', 'b');
    await wait(120);
    expect(document.activeElement).toBe(field('b'));
  });

  it('leaves somebody who has gone on to something else where they are', async () => {
    send();
    field('other').focus();
    wrong('b');
    await wait(120);
    expect(document.activeElement).toBe(field('other'));
  });

  it('does nothing until something is sent', async () => {
    box.querySelector('button')!.focus();
    wrong('b');
    await wait(120);
    expect(document.activeElement).toBe(box.querySelector('button'));
  });
});
