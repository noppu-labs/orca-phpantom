// Which language a file is, decided in one place for the locator and for the editor's peek previews.

import { BLADE_SUFFIX, PHP_EXTENSIONS, TWIG_SUFFIX } from '../constants/languages.ts';
import type { Language } from '../protocol.ts';

/** For Twig and PHP only: a name that is only the suffix, such as `.twig` or `.php`, is a hidden file, not one to open. */
const endsWithLonger = (name: string, suffix: string): boolean =>
  name.endsWith(suffix) && name.length > suffix.length;

/**
 * The language of a file name in any case, or null for a file this plugin does not open. Blade is checked first: a Blade file ends in .php too.
 * Unlike Twig and PHP, a file named exactly `.blade.php` is Blade: it was before this function existed, and that is kept.
 */
function languageOfName(name: string): Language | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(BLADE_SUFFIX)) {
    return 'blade';
  }
  if (endsWithLonger(lower, TWIG_SUFFIX)) {
    return 'twig';
  }
  if (PHP_EXTENSIONS.some((extension) => endsWithLonger(lower, extension))) {
    return 'php';
  }
  return null;
}

/** The language a page set before the bundle loaded. A page that sets none is the PHP editor's. */
function pageLanguage(value: unknown): Language {
  return value === 'twig' || value === 'blade' ? value : 'php';
}

export { languageOfName, pageLanguage };
