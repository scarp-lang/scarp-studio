import { describe, expect, it, vi } from 'vitest';
import { editorContentAfterMonacoChange } from './editorContent';

describe('editorContentAfterMonacoChange', () => {
  it('uses the ordinary Monaco callback when no mounted-model reader is current', () => {
    expect(editorContentAfterMonacoChange('print("ok");', null))
      .toBe('print("ok");');
  });

  it('uses an empty fallback when the wrapper supplies undefined', () => {
    expect(editorContentAfterMonacoChange(undefined, null)).toBe('');
  });

  it('prefers the mounted model value so a leading BOM is preserved', () => {
    const read = vi.fn(() => '\uFEFFprint("edited");\r\n');
    expect(editorContentAfterMonacoChange('print("edited");\r\n', read))
      .toBe('\uFEFFprint("edited");\r\n');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('preserves the model newline convention together with the BOM', () => {
    const read = () => '\uFEFFone\r\ntwo\r\n';
    expect(editorContentAfterMonacoChange('\uFEFFone\ntwo\n', read))
      .toBe('\uFEFFone\r\ntwo\r\n');
  });

  it('falls back safely if a mounted model is disposed during the change', () => {
    const read = vi.fn(() => { throw new Error('disposed'); });
    expect(editorContentAfterMonacoChange('latest callback text', read))
      .toBe('latest callback text');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
