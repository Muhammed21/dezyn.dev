export const CLIENT_NAME_MAX_LENGTH = 60;

const INVISIBLE = /\p{Cf}/gu;
const BLANK = /[\p{Cc}\s]+/gu;

const truncated = (name: string) => {
  const characters = Array.from(name);
  return characters.length > CLIENT_NAME_MAX_LENGTH
    ? `${characters.slice(0, CLIENT_NAME_MAX_LENGTH - 1).join("")}…`
    : name;
};

export const displayedClientName = (name: string | null): string | null => {
  const visible = (name ?? "").replace(INVISIBLE, "").replace(BLANK, " ").trim();
  return visible === "" ? null : truncated(visible);
};

const hostOf = (uri: string) => {
  try {
    return new URL(uri).host;
  } catch {
    return "";
  }
};

export const redirectHostOf = (redirectUris: readonly string[]): string | null => {
  const [first] = redirectUris;
  const host = first === undefined ? "" : hostOf(first);
  return host === "" ? null : host;
};
