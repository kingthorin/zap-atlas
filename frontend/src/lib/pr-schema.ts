import { DbColumn, DbEdge, DbSchema, DbTable } from "./data";

/** Flyway version of a migration file name (`V1.2__Name.sql`), as numbers; null when the file is not a versioned migration. */
const versionOf = (path: string): number[] | null => {
  const m = path.split("/").pop()!.match(/^V(\d+(?:[._]\d+)*)__.*\.sql$/i);
  return m ? m[1].split(/[._]/).map(Number) : null;
};
const compare = (a: number[], b: number[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };

const unquote = (s: string) => s.trim().replace(/^["`\[]|["`\]]$/g, "");
/** Split on commas that are not inside parentheses or quotes. */
function splitTop(body: string): string[] {
  const out: string[] = []; let depth = 0, q = "", cur = "";
  for (const c of body) {
    if (q) { cur += c; if (c === q) q = ""; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === "(") depth++; else if (c === ")") depth--;
    if (c === "," && depth === 0) { out.push(cur); cur = ""; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const NAME = String.raw`((?:"[^"]+"|` + "`[^`]+`" + String.raw`|\[[^\]]+\]|[\w$.]+))`;
const TYPE = String.raw`([A-Za-z_]+(?:\s*\([^)]*\))?(?:\s+(?:PRECISION|VARYING))?)`;

function column(def: string): DbColumn | null {
  const m = def.trim().match(new RegExp(`^${NAME}\\s+${TYPE}([\\s\\S]*)$`));
  if (!m) return null;
  const rest = m[3], upper = rest.toUpperCase();
  const dflt = rest.match(/\bDEFAULT\s+('(?:[^']|'')*'|\([^)]*\)|[^\s,]+)/i)?.[1] ?? null;
  const identity = /\bIDENTITY\b|\bAUTO_INCREMENT\b|\bSERIAL\b/.test(upper) || /^SERIAL$/i.test(m[2]);
  const pk = /\bPRIMARY\s+KEY\b/.test(upper);
  return { name: unquote(m[1]), type: m[2].replace(/\s+/g, " ").toUpperCase(), pk, nullable: !pk && !/\bNOT\s+NULL\b/.test(upper), identity,
    default: dflt ?? (identity ? "AS IDENTITY" : null) };
}

interface Raw { name: string; file: string; columns: DbColumn[]; fks: { from: string; table: string; to: string }[] }

/** Replay Flyway migrations (CREATE TABLE and the common ALTER TABLE forms) in version order: the tables as they stand after the last one. */
export function parseMigrations(files: Record<string, string>): Raw[] {
  const tables = new Map<string, Raw>();
  const ordered = Object.entries(files).filter(([p]) => versionOf(p)).sort((a, b) => compare(versionOf(a[0])!, versionOf(b[0])!));
  for (const [file, raw] of ordered) {
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
    for (const stmt of text.split(/;\s*(?:\n|$)/)) {
      const create = stmt.match(new RegExp(`CREATE\\s+(?:(?:CACHED|MEMORY|TEMP(?:ORARY)?|GLOBAL|LOCAL|UNLOGGED)\\s+)*TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}\\s*\\(([\\s\\S]*)\\)[^)]*$`, "i"));
      if (create) {
        const name = unquote(create[1]).split(".").pop()!, t: Raw = { name, file, columns: [], fks: [] };
        const pks: string[] = [];
        for (const part of splitTop(create[2])) {
          const p = part.trim();
          const pk = p.match(/^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]*)\)/i);
          const fk = p.match(new RegExp(`^(?:CONSTRAINT\\s+\\S+\\s+)?FOREIGN\\s+KEY\\s*\\(([^)]*)\\)\\s*REFERENCES\\s+${NAME}\\s*(?:\\(([^)]*)\\))?`, "i"));
          if (pk) pks.push(...pk[1].split(",").map(unquote));
          else if (fk) fk[1].split(",").forEach((c, i) => t.fks.push({ from: unquote(c), table: unquote(fk[2]).split(".").pop()!, to: unquote((fk[3] ?? "").split(",")[i] ?? "") }));
          else if (/^(?:CONSTRAINT|UNIQUE|KEY|INDEX|CHECK)\b/i.test(p)) continue;
          else {
            const c = column(p);
            if (c) {
              t.columns.push(c);
              const ref = p.match(new RegExp(`\\bREFERENCES\\s+${NAME}\\s*(?:\\(([^)]*)\\))?`, "i"));
              if (ref) t.fks.push({ from: c.name, table: unquote(ref[1]).split(".").pop()!, to: unquote(ref[2] ?? "") });
            }
          }
        }
        for (const c of t.columns) if (pks.includes(c.name)) { c.pk = true; c.nullable = false; }
        tables.set(name.toUpperCase(), t);
        continue;
      }
      const alter = stmt.match(new RegExp(`ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${NAME}\\s+([\\s\\S]*)$`, "i"));
      const drop = stmt.match(new RegExp(`DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${NAME}`, "i"));
      if (drop) { tables.delete(unquote(drop[1]).split(".").pop()!.toUpperCase()); continue; }
      const t = alter && tables.get(unquote(alter[1]).split(".").pop()!.toUpperCase());
      if (!alter || !t) continue;
      const act = alter[2].trim();
      const add = act.match(/^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]*)$/i);
      const dropCol = act.match(new RegExp(`^DROP\\s+COLUMN\\s+(?:IF\\s+EXISTS\\s+)?${NAME}`, "i"));
      const alterCol = act.match(new RegExp(`^(?:ALTER|MODIFY)\\s+(?:COLUMN\\s+)?${NAME}\\s+(?:SET\\s+DATA\\s+TYPE\\s+|TYPE\\s+)?${TYPE}([\\s\\S]*)$`, "i"));
      const renameCol = act.match(new RegExp(`^ALTER\\s+COLUMN\\s+${NAME}\\s+RENAME\\s+TO\\s+${NAME}`, "i")) ?? act.match(new RegExp(`^RENAME\\s+COLUMN\\s+${NAME}\\s+TO\\s+${NAME}`, "i"));
      if (renameCol) { const c = t.columns.find(x => x.name.toUpperCase() === unquote(renameCol[1]).toUpperCase()); if (c) c.name = unquote(renameCol[2]); }
      else if (dropCol) t.columns = t.columns.filter(c => c.name.toUpperCase() !== unquote(dropCol[1]).toUpperCase());
      else if (add) {
        const fk = add[1].match(new RegExp(`^(?:CONSTRAINT\\s+\\S+\\s+)?FOREIGN\\s+KEY\\s*\\(([^)]*)\\)\\s*REFERENCES\\s+${NAME}\\s*(?:\\(([^)]*)\\))?`, "i"));
        if (fk) fk[1].split(",").forEach((c, i) => t.fks.push({ from: unquote(c), table: unquote(fk[2]).split(".").pop()!, to: unquote((fk[3] ?? "").split(",")[i] ?? "") }));
        else if (!/^(?:CONSTRAINT|PRIMARY|UNIQUE|KEY|INDEX|CHECK)\b/i.test(add[1].trim())) { const c = column(add[1]); if (c) t.columns.push(c); }
      } else if (alterCol && !/^RENAME/i.test(alterCol[3].trim())) {
        const c = t.columns.find(x => x.name.toUpperCase() === unquote(alterCol[1]).toUpperCase());
        if (c && !/^(?:SET|DROP)$/i.test(alterCol[2])) c.type = alterCol[2].toUpperCase();
      }
    }
  }
  return [...tables.values()];
}

const JAVA_TYPE: Record<string, string> = { String: "VARCHAR", int: "INTEGER", Integer: "INTEGER", long: "BIGINT", Long: "BIGINT", boolean: "BOOLEAN", Boolean: "BOOLEAN",
  double: "DOUBLE", Double: "DOUBLE", float: "REAL", Float: "REAL", short: "SMALLINT", Short: "SMALLINT", Date: "TIMESTAMP", Timestamp: "TIMESTAMP", Instant: "TIMESTAMP", byte: "TINYINT", "byte[]": "VARBINARY" };

/** JDO-annotated classes (`@PersistenceCapable(table = "T")`, `@Column`, `@PrimaryKey`) in Java text, as tables; a field with no `@Column` is still stored by JDO and is listed under its field name. */
export function parseJdo(sources: Record<string, string>): Raw[] {
  const out: Raw[] = [];
  for (const [file, text] of Object.entries(sources)) {
    const cap = text.match(/@PersistenceCapable\s*\(([^)]*)\)\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public\s+|final\s+|abstract\s+)*class\s+(\w+)/);
    if (!cap) continue;
    const name = cap[1].match(/\btable\s*=\s*"([^"]+)"/)?.[1] ?? cap[2];
    const body = text.slice((cap.index ?? 0) + cap[0].length);
    const columns: DbColumn[] = [];
    const field = /((?:@\w+(?:\((?:[^()]|\([^)]*\))*\))?\s*)+)(?:private|protected|public)?\s+(?:final\s+)?([\w.<>\[\]]+)\s+(\w+)\s*(?:=[^;]*)?;/g;
    for (let f; (f = field.exec(body)); ) {
      const ann = f[1];
      if (/@NotPersistent\b/.test(ann) || !/@(?:Column|PrimaryKey|Persistent)\b/.test(ann)) continue;
      const col = ann.match(/@Column\s*\(([^)]*)\)/)?.[1] ?? "", cn = col.match(/\bname\s*=\s*"([^"]+)"/)?.[1] ?? f[3];
      const len = col.match(/\blength\s*=\s*(\d+)/)?.[1], base = JAVA_TYPE[f[2].split(".").pop()!] ?? "OBJECT";
      const pk = /@PrimaryKey\b/.test(ann), identity = /IdGeneratorStrategy\.IDENTITY/.test(ann);
      columns.push({ name: cn, type: base === "VARCHAR" ? `VARCHAR(${len ?? 255})` : base, pk, nullable: !pk && !/allowsNull\s*=\s*"false"/.test(col) && !/^(?:int|long|boolean|double|float|short|byte)$/.test(f[2]), identity, default: null });
    }
    out.push({ name, file, columns, fks: [] });
  }
  return out;
}

/** Tables a repository Atlas does not hold defines: Flyway migrations (read in version order) first, then JDO classes for tables the migrations do not create. `core` links a foreign key or a same-named column to a core table. */
export function externalSchema(owner: string, repo: string, sql: Record<string, string>, java: Record<string, string>, core: DbSchema[]): { schema: DbSchema | null; sqlFiles: number; jdoClasses: number } {
  const mig = parseMigrations(sql), jdo = parseJdo(java), have = new Set(mig.map(t => t.name.toUpperCase()));
  const raw = [...mig, ...jdo.filter(t => !have.has(t.name.toUpperCase()))];
  const mjdo = new Map(jdo.map(t => [t.name.toUpperCase(), t.file]));
  if (!raw.length) return { schema: null, sqlFiles: Object.keys(sql).length, jdoClasses: jdo.length };
  const id = `pr:${owner}/${repo}`, tid = (n: string) => `table:${id}:${n}`;
  const coreTables = new Map(core.flatMap(s => s.tables.filter(t => !t.external).map(t => [t.name.toUpperCase(), t] as const)));
  const mine = new Map(raw.map(t => [t.name.toUpperCase(), t]));
  const tables: DbTable[] = raw.map(t => ({ id: tid(t.name), name: t.name, files: [t.file], owner: mjdo.get(t.name.toUpperCase()) ?? null, columns: t.columns }));
  const edges: DbEdge[] = [];
  for (const t of raw) {
    const byTarget = new Map<string, [string, string][]>();
    for (const fk of t.fks) {
      const target = mine.get(fk.table.toUpperCase()) ? tid(mine.get(fk.table.toUpperCase())!.name) : coreTables.get(fk.table.toUpperCase())?.id;
      if (!target) continue;
      byTarget.set(target, [...(byTarget.get(target) ?? []), [fk.from, fk.to || (mine.get(fk.table.toUpperCase())?.columns.find(c => c.pk)?.name ?? coreTables.get(fk.table.toUpperCase())?.columns.find(c => c.pk)?.name ?? fk.from)]]);
    }
    for (const [to, columns] of byTarget) edges.push({ from: tid(t.name), to, kind: "declared", columns });
    // a column with no declared key that is named like a core table's key (HISTORY_ID, HISTORYID) is an inferred link, as in the core schemas
    const declared = new Set(t.fks.map(f => f.from));
    for (const c of t.columns) {
      if (declared.has(c.name)) continue;
      const key = c.name.toUpperCase().replace(/_/g, ""), hit = [...coreTables.values()].find(ct => key === `${ct.name.toUpperCase().replace(/_/g, "")}ID`);
      const pk = hit?.columns.find(x => x.pk);
      if (hit && pk) edges.push({ from: tid(t.name), to: hit.id, kind: "inferred", columns: [[c.name, pk.name]] });
    }
  }
  return { schema: { id, repository: `${owner}/${repo}`, title: `${owner}/${repo}`, tables, edges }, sqlFiles: Object.keys(sql).length, jdoClasses: jdo.length };
}
