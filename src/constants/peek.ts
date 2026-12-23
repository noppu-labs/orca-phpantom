// How many files one peek reads: the worker stops there, and the editor asks for no more, since a long list of URIs could pass Orca's 64 KiB request limit.
const PEEK_MAX_FILES = 25;

export { PEEK_MAX_FILES };
