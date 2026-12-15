import type { PostgrestError } from "@supabase/supabase-js";

const PAGE_SIZE = 500;

type PageResult<T> = {
  data: T[] | null;
  error: PostgrestError | null;
  count: number | null;
};

/**
 * Lê todas as páginas de uma consulta do Supabase, sem depender do limite de
 * linhas por resposta da API. A consulta precisa pedir `{ count: "exact" }` e ter
 * uma ordenação estável (por exemplo, terminar em `id`).
 *
 * Usa a contagem total, e não o tamanho da página, para saber quando parar: o
 * servidor pode limitar cada página a menos linhas do que o pedido. Uma falha em
 * qualquer página devolve o erro, nunca uma lista parcial.
 */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[] | null; error: PostgrestError | null }> {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0 || count === null || rows.length >= count) {
      return { data: rows, error: null };
    }
  }
}
