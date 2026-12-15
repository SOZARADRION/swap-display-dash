import type { PostgrestError } from "@supabase/supabase-js";

/** Linhas por página. Precisa ser menor ou igual ao limite de linhas da API (padrão 1.000). */
export const PAGE_SIZE = 500;

type PageResult<T> = {
  data: T[] | null;
  error: PostgrestError | null;
  /** Linhas que ainda casam com a consulta a partir do cursor (`{ count: "exact" }`). */
  count: number | null;
};

/**
 * Lê todas as páginas de uma consulta do Supabase por cursor: cada página começa
 * depois da última linha recebida, e não em uma posição. Assim, um pedido
 * excluído ou alterado durante a leitura não faz outro pedido pular de página.
 *
 * `fetchPage` recebe a última linha da página anterior (ou `null` na primeira) e
 * aplica o filtro de `afterRowFilter`, a mesma ordenação e `limit(PAGE_SIZE)`.
 * A contagem das linhas restantes diz quando parar, mesmo que o servidor devolva
 * menos linhas do que o pedido. Uma falha em qualquer página devolve o erro,
 * nunca uma lista parcial.
 */
export async function fetchAllPages<T>(
  fetchPage: (after: T | null) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[] | null; error: PostgrestError | null }> {
  const rows: T[] = [];
  let after: T | null = null;
  for (;;) {
    const { data, error, count } = await fetchPage(after);
    if (error) return { data: null, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0 || count === null || page.length >= count) {
      return { data: rows, error: null };
    }
    after = page[page.length - 1];
  }
}

/**
 * Filtro para `.or()` que continua uma leitura ordenada por `field` e depois por
 * `id` crescente, a partir da linha `row`. O `id` desempata linhas com o mesmo
 * valor em `field`.
 */
export function afterRowFilter(
  field: string,
  direction: "asc" | "desc",
  row: { id: string } & Record<string, unknown>,
) {
  const value = String(row[field]);
  const operator = direction === "asc" ? "gt" : "lt";
  return `${field}.${operator}."${value}",and(${field}.eq."${value}",id.gt."${row.id}")`;
}
