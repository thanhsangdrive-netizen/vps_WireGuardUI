export declare const fill: (s: string, vars?: Record<string, unknown>) => string;
export declare function createTranslator(
  dict?: Record<string, string>,
  serverDict?: Record<string, string>,
  lang?: string,
): {
  t: (str: string, vars?: Record<string, string | number | null | undefined>) => string;
  tServer: (msg: unknown) => string;
  raw: (str: string) => string;
};
