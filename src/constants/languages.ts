// The file names each language claims.
// No imports: the editor bundle reads this too.

/** The extensions a php document can have: .php and the ones Drupal uses for PHP. */
const PHP_EXTENSIONS: readonly string[] = [
  '.php',
  '.module',
  '.install',
  '.theme',
  '.profile',
  '.inc',
  '.engine',
];
const BLADE_SUFFIX = '.blade.php';
/** Also covers .html.twig. Never .html or .htm: PHPantom takes those as templates too, but they are everyone's HTML files. */
const TWIG_SUFFIX = '.twig';

export { BLADE_SUFFIX, PHP_EXTENSIONS, TWIG_SUFFIX };
