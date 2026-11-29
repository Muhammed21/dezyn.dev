import { type Statement, type Token, sqlStatements } from "./sql-statements.ts";

type Tokens = readonly Token[];
type QualifiedName = { readonly parts: readonly string[]; readonly next: number };

const ADDITIVE_PREFIXES = [
  ["create", "index"],
  ["create", "unique", "index"],
  ["create", "type"],
];

const ADDITIVE_PRIVILEGES = new Set(["select", "insert", "references", "usage"]);

const DEFAULT_CALLS = ["now", "gen_random_uuid"];

const TABLE_FILLERS = ["as", "execute"];

const folded = (text: string): string =>
  text.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());

const isKeyword = (token: Token | undefined, keyword: string): boolean =>
  token?.kind === "word" && folded(token.text) === keyword;

const isSymbol = (token: Token | undefined, symbol: string): boolean =>
  token?.kind === "symbol" && token.text === symbol;

const startsWith = (tokens: Tokens, keywords: readonly string[]): boolean =>
  keywords.every((keyword, index) => isKeyword(tokens[index], keyword));

const namePart = (token: Token | undefined): string | undefined => {
  if (token?.kind === "word") return folded(token.text);
  if (token?.kind === "quoted") return token.text.slice(1, -1).replaceAll('""', '"');
  return undefined;
};

const qualifiedName = (tokens: Tokens, start: number): QualifiedName | undefined => {
  const first = namePart(tokens[start]);
  if (first === undefined) return undefined;
  if (!isSymbol(tokens[start + 1], ".")) return { parts: [first], next: start + 1 };
  const rest = qualifiedName(tokens, start + 2);
  return rest === undefined ? undefined : { parts: [first, ...rest.parts], next: rest.next };
};

const tableKey = ({ parts }: QualifiedName): string =>
  JSON.stringify(parts.length === 2 && parts[0] === "public" ? parts.slice(1) : parts);

const depthChange = (token: Token): number => {
  if (isSymbol(token, "(")) return 1;
  return isSymbol(token, ")") ? -1 : 0;
};

const depthsBefore = (tokens: Tokens): readonly number[] =>
  tokens.reduce<{ readonly depth: number; readonly depths: readonly number[] }>(
    ({ depth, depths }, token) => ({
      depth: depth + depthChange(token),
      depths: [...depths, depth],
    }),
    { depth: 0, depths: [] },
  ).depths;

const topLevelTokens = (tokens: Tokens): Tokens => {
  const depths = depthsBefore(tokens);
  return tokens.filter((_token, index) => depths[index] === 0);
};

type Parenthesis = { readonly start: number; readonly inner: Tokens };

const parentheses = (tokens: Tokens): readonly Parenthesis[] =>
  tokens.flatMap((token, start) => {
    if (!isSymbol(token, "(")) return [];
    const rest = tokens.slice(start + 1);
    const end = rest.findIndex((next) => isSymbol(next, ")"));
    return [{ start, inner: end === -1 ? rest : rest.slice(0, end) }];
  });

const containsSequence = (tokens: Tokens, keywords: readonly string[]): boolean =>
  tokens.some((_token, index) => startsWith(tokens.slice(index), keywords));

const topLevelGroups = (tokens: Tokens): readonly Tokens[] =>
  tokens.reduce<{ readonly depth: number; readonly groups: readonly Tokens[] }>(
    ({ depth, groups }, token) => {
      if (depth === 0 && isSymbol(token, ",")) return { depth, groups: [...groups, []] };
      const last = groups.at(-1) ?? [];
      return {
        depth: depth + depthChange(token),
        groups: [...groups.slice(0, -1), [...last, token]],
      };
    },
    { depth: 0, groups: [[]] },
  ).groups;

const alteredTable = (tokens: Tokens): QualifiedName | undefined =>
  startsWith(tokens, ["alter", "table"]) ? qualifiedName(tokens, 2) : undefined;

const isEmptyTableCreation = (tokens: Tokens): boolean => {
  if (!startsWith(tokens, ["create", "table"])) return false;
  const topLevel = topLevelTokens(tokens);
  return (
    !topLevel.some((token) => TABLE_FILLERS.some((keyword) => isKeyword(token, keyword))) &&
    !containsSequence(topLevel, ["partition", "of"])
  );
};

const createdTable = (tokens: Tokens): string[] => {
  if (!isEmptyTableCreation(tokens)) return [];
  const name = qualifiedName(tokens, 2);
  return name !== undefined && isSymbol(tokens[name.next], "(") ? [tableKey(name)] : [];
};

const isTypeModifierList = ({ inner }: Parenthesis): boolean =>
  inner.length > 0 && inner.every((token) => /^\d+$/.test(token.text) || isSymbol(token, ","));

const isTimestampCall = (tokens: Tokens, { start, inner }: Parenthesis): boolean =>
  inner.length === 0 &&
  DEFAULT_CALLS.some((name) => isKeyword(tokens[start - 1], name)) &&
  !isSymbol(tokens[start - 2], ".");

const callsNoFunction = (definition: Tokens): boolean => {
  const defaultAt = definition.findIndex((token) => isKeyword(token, "default"));
  const valueStart = defaultAt === -1 ? definition.length : defaultAt;
  const value = definition.slice(valueStart);
  return (
    parentheses(definition.slice(0, valueStart)).every(isTypeModifierList) &&
    parentheses(value).every((parenthesis) => isTimestampCall(value, parenthesis))
  );
};

const isSafeColumnAddition = (tokens: Tokens): boolean => {
  const table = alteredTable(tokens);
  if (table === undefined) return false;
  if (!isKeyword(tokens[table.next], "add") || !isKeyword(tokens[table.next + 1], "column")) {
    return false;
  }
  const definition = tokens.slice(table.next + 2);
  if (definition.length === 0 || topLevelGroups(definition).length > 1) return false;
  if (!callsNoFunction(definition)) return false;
  const notNull = definition.some(
    (token, index) => isKeyword(token, "not") && isKeyword(definition[index + 1], "null"),
  );
  return !notNull || definition.some((token) => isKeyword(token, "default"));
};

const isColumnList = (tokens: Tokens): boolean =>
  isSymbol(tokens[0], "(") &&
  isSymbol(tokens.at(-1), ")") &&
  tokens.slice(1, -1).every((token) => namePart(token) !== undefined || isSymbol(token, ","));

const isAdditivePrivilege = ([privilege, ...columns]: Tokens): boolean =>
  privilege?.kind === "word" &&
  ADDITIVE_PRIVILEGES.has(folded(privilege.text)) &&
  (columns.length === 0 || isColumnList(columns));

const isAdditiveGrant = (tokens: Tokens): boolean => {
  if (!isKeyword(tokens[0], "grant")) return false;
  const on = tokens.findIndex((token) => isKeyword(token, "on"));
  if (on === -1) return false;
  const grantees = tokens.slice(tokens.findIndex((token) => isKeyword(token, "to")) + 1);
  return (
    topLevelGroups(tokens.slice(1, on)).every(isAdditivePrivilege) &&
    !tokens.some((token) => isKeyword(token, "with")) &&
    !grantees.some((token) => namePart(token) === "public")
  );
};

const isEmptySchemaCreation = (tokens: Tokens): boolean => {
  if (!startsWith(tokens, ["create", "schema"])) return false;
  const name = startsWith(tokens.slice(2), ["if", "not", "exists"]) ? 5 : 2;
  return tokens.length === name + 1 && namePart(tokens[name]) !== undefined;
};

const altersCreatedTable = (tokens: Tokens, createdTables: ReadonlySet<string>): boolean => {
  const table = alteredTable(tokens);
  return (
    table !== undefined &&
    createdTables.has(tableKey(table)) &&
    !containsSequence(topLevelTokens(tokens), ["attach", "partition"])
  );
};

const isAdditive = ({ tokens, closed }: Statement, createdTables: ReadonlySet<string>): boolean =>
  closed &&
  (ADDITIVE_PREFIXES.some((prefix) => startsWith(tokens, prefix)) ||
    isEmptyTableCreation(tokens) ||
    isEmptySchemaCreation(tokens) ||
    isAdditiveGrant(tokens) ||
    isSafeColumnAddition(tokens) ||
    altersCreatedTable(tokens, createdTables));

export const rejectedStatements = (sql: string): readonly string[] => {
  const all = sqlStatements(sql);
  const createdTables = new Set(all.flatMap(({ tokens }) => createdTable(tokens)));
  return all.filter((statement) => !isAdditive(statement, createdTables)).map(({ text }) => text);
};
