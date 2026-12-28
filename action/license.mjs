import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MAX_FILE_BYTES = 262144;
const MAX_LICENSE_FILES = 100;
const LICENSE_FILE = /^(?:license|licence|copying)(?:[-_.].*)?$/i;
const OPERATORS = new Set(["AND", "OR", "WITH"]);

const LICENSES = {
  MIT: {
    category: "permissive",
    summary: "Permissive: redistribution is allowed if copyright and license notices are preserved; it comes without warranty.",
  },
  "AGPL-3.0": {
    category: "network-copyleft",
    summary: "Network copyleft: AGPL adds network-use terms; review source-sharing conditions and whether the grant is version 3 only or later.",
  },
  "Apache-2.0": {
    category: "permissive",
    summary: "Permissive: preserve notices, mark changes, and check its express patent and NOTICE terms.",
    review_required: true,
  },
  "LGPL-2.1": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; check whether the grant is version 2.1 only or later.",
  },
  "BSD-2-Clause": {
    category: "permissive",
    summary: "Permissive: preserve copyright, conditions, and disclaimer in source or binary redistribution.",
  },
  "LGPL-3.0": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; check whether the grant is version 3 only or later.",
  },
  "BSD-3-Clause": {
    category: "permissive",
    summary: "Permissive: preserve notices and do not use contributors' names to endorse derived products.",
  },
  ISC: {
    category: "permissive",
    summary: "Permissive: preserve the copyright and permission notice; it comes without warranty.",
  },
  "GPL-2.0-only": {
    category: "copyleft",
    summary: "Copyleft: distributing covered derivative works can require corresponding source under GPL-2.0-only.",
  },
  "GPL-2.0": {
    category: "copyleft",
    summary: "Copyleft: distribution of covered derivative works may require corresponding source; check whether the grant is version 2 only or later.",
  },
  "GPL-2.0-or-later": {
    category: "copyleft",
    summary: "Copyleft: distributing covered derivative works can require corresponding source under GPL-2.0-or-later.",
  },
  "GPL-3.0-only": {
    category: "copyleft",
    summary: "Copyleft: distributing covered derivative works can require corresponding source under GPL-3.0-only.",
  },
  "GPL-3.0": {
    category: "copyleft",
    summary: "Copyleft: distribution of covered derivative works may require corresponding source; check whether the grant is version 3 only or later.",
  },
  "GPL-3.0-or-later": {
    category: "copyleft",
    summary: "Copyleft: distributing covered derivative works can require corresponding source under GPL-3.0-or-later.",
  },
  "AGPL-3.0-only": {
    category: "network-copyleft",
    summary: "Network copyleft: source-sharing terms can also apply when users interact with a modified version over a network.",
  },
  "AGPL-3.0-or-later": {
    category: "network-copyleft",
    summary: "Network copyleft: source-sharing terms can also apply when users interact with a modified version over a network.",
  },
  "LGPL-2.1-only": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; review the exact use and license text.",
  },
  "LGPL-2.1-or-later": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; review the exact use and license text.",
  },
  "LGPL-3.0-only": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; review the exact use and license text.",
  },
  "LGPL-3.0-or-later": {
    category: "copyleft",
    summary: "Library copyleft: distribution and linking conditions differ from GPL; review the exact use and license text.",
  },
  "MPL-2.0": {
    category: "file-copyleft",
    summary: "File-level copyleft: modified MPL-covered files generally remain under MPL when distributed.",
  },
};

const addWarning = (warnings, source, reason) => warnings.push(`${source}: ${reason}`);

function parseExpression(value) {
  const expression = String(value).trim().replace(/\s+/g, " ");
  const tokens = [];
  const tokenPattern = /\s*([A-Za-z0-9][A-Za-z0-9.+-]*(?::[A-Za-z0-9][A-Za-z0-9.+-]*)?|[()])/gy;
  let tokenizationValid = true;
  while (tokenPattern.lastIndex < expression.length) {
    const match = tokenPattern.exec(expression);
    if (!match) {
      tokenizationValid = false;
      break;
    }
    tokens.push(match[1]);
  }
  let position = 0;
  const identifiers = [];
  const exceptions = [];
  const isOperator = (operator) => tokens[position]?.toUpperCase() === operator;
  const parsePrimary = () => {
    if (tokens[position] === "(") {
      position++;
      const nested = parseOr();
      if (tokens[position] !== ")") throw new Error("unclosed expression");
      position++;
      return nested;
    }
    const id = tokens[position];
    if (!id || id === ")" || OPERATORS.has(id.toUpperCase())) throw new Error("expected identifier");
    identifiers.push(id);
    position++;
    if (isOperator("WITH")) {
      position++;
      const exception = tokens[position];
      if (!exception || exception === ")" || OPERATORS.has(exception.toUpperCase())) throw new Error("expected exception identifier");
      exceptions.push(exception);
      position++;
    }
  };
  const parseAnd = () => {
    parsePrimary();
    while (isOperator("AND")) {
      position++;
      parsePrimary();
    }
  };
  const parseOr = () => {
    parseAnd();
    while (isOperator("OR")) {
      position++;
      parseAnd();
    }
  };
  let valid = false;
  try {
    parseOr();
    valid = tokenizationValid && position === tokens.length && tokens.length > 0;
  } catch {
    valid = false;
  }
  if (!valid) identifiers.splice(0, identifiers.length, "UNKNOWN");
  const compound = !valid || identifiers.length !== 1 || exceptions.length > 0 || tokens.some((token) => OPERATORS.has(token.toUpperCase()));
  return {
    expression,
    identifiers: [...new Set(identifiers)],
    exceptions: [...new Set(exceptions)],
    compound,
  };
}

function identifyText(text) {
  const spdx = [...text.matchAll(/SPDX-License-Identifier:\s*([A-Za-z0-9.+\-() \t]+)/gi)]
    .map((match) => match[1].trim());
  if (spdx.length) return [...new Set(spdx)];

  const lower = text.toLowerCase().replace(/\s+/g, " ");
  if (lower.includes("gnu affero general public license") && /version\s+3/.test(lower)) return ["AGPL-3.0"];
  if (lower.includes("gnu general public license") && /version\s+3/.test(lower)) return ["GPL-3.0"];
  if (lower.includes("gnu general public license") && /version\s+2/.test(lower)) return ["GPL-2.0"];
  if (lower.includes("apache license") && /version\s+2\.0/.test(lower)) return ["Apache-2.0"];
  if (lower.includes("mozilla public license") && /version\s+2\.0/.test(lower)) return ["MPL-2.0"];
  if (
    lower.includes("permission is hereby granted, free of charge, to any person obtaining a copy") &&
    lower.includes("the software is provided \"as is\"")
  ) return ["MIT"];
  if (
    lower.includes("redistribution and use in source and binary forms") &&
    lower.includes("neither the name of") &&
    lower.includes("nor the names of its contributors")
  ) return ["BSD-3-Clause"];
  if (
    lower.includes("redistribution and use in source and binary forms") &&
    /1\.\s*redistributions? of source code/.test(lower) &&
    /2\.\s*redistributions? in binary form/.test(lower) &&
    !/3\.\s*neither/.test(lower)
  ) return ["BSD-2-Clause"];
  if (lower.includes("permission to use, copy, modify, and/or distribute this software")) return ["ISC"];
  return [];
}

function licenseFileExpression(name, text) {
  const fromText = identifyText(text);
  if (fromText.length) return fromText;
  const base = name.replace(/\.(?:md|rst|txt)$/i, "");
  const named = /^(?:license|licence|copying)[-_.](.+)$/i.exec(base);
  return named ? [named[1].replace(/_/g, "-")] : ["Unrecognized license text"];
}

function addDeclaration(declarations, expression, source) {
  if (typeof expression !== "string" || !expression.trim()) return;
  const parsed = parseExpression(expression);
  const existing = declarations.find((d) => d.expression === parsed.expression);
  if (existing) {
    existing.sources.push(source);
  } else {
    declarations.push({ ...parsed, sources: [source] });
  }
}

function addJsonManifest(root, name, declarations, warnings) {
  const path = join(root, name);
  try {
    if (!lstatSync(path).isFile()) return;
    const data = JSON.parse(readFileSync(path, "utf8"));
    const values = data.license ?? data.licenses;
    if (typeof values === "string") addDeclaration(declarations, values, name);
    else if (Array.isArray(values)) {
      for (const value of values) {
        const expression = typeof value === "string" ? value : value?.type;
        if (typeof expression === "string") addDeclaration(declarations, expression, name);
        else addWarning(warnings, name, "license entry could not be read");
      }
    } else if (values && typeof values === "object" && typeof values.type === "string") {
      addDeclaration(declarations, values.type, name);
    }
  } catch (error) {
    if (error.code !== "ENOENT") addWarning(warnings, name, "manifest could not be parsed");
  }
}

function addTomlManifest(root, name, sections, declarations, warnings) {
  const path = join(root, name);
  let text;
  try {
    if (!lstatSync(path).isFile()) return;
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") addWarning(warnings, name, "manifest could not be read");
    return;
  }
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const sectionMatch = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1].trim();
      continue;
    }
    if (!sections.has(section)) continue;
    const match = /^\s*license\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    const value = match[1].trim();
    const quoted = /^(["'])(.*?)\1$/.exec(value);
    const tableText = /\btext\s*=\s*(["'])(.*?)\1/.exec(value);
    if (quoted) addDeclaration(declarations, quoted[2], name);
    else if (tableText) addDeclaration(declarations, tableText[2], name);
    else addWarning(warnings, name, "license field is not a simple SPDX expression");
  }
}

function addLicenseFiles(root, declarations, warnings) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    addWarning(warnings, ".", "repository root could not be scanned");
    return;
  }
  const files = entries
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => ({ path: join(root, entry.name), source: entry.name, idName: entry.name }));
  const licenseDirectory = join(root, "LICENSES");
  try {
    if (lstatSync(licenseDirectory).isDirectory()) {
      const nested = readdirSync(licenseDirectory, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .sort((a, b) => a.name.localeCompare(b.name));
      if (nested.length > MAX_LICENSE_FILES) addWarning(warnings, "LICENSES", `only the first ${MAX_LICENSE_FILES} license files were scanned`);
      for (const entry of nested.slice(0, MAX_LICENSE_FILES)) {
        files.push({
          path: join(licenseDirectory, entry.name),
          source: `LICENSES/${entry.name}`,
          idName: `LICENSE-${entry.name}`,
        });
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") addWarning(warnings, "LICENSES", "directory could not be scanned");
  }
  for (const file of files) {
    try {
      const stat = lstatSync(file.path);
      if (stat.size > MAX_FILE_BYTES) {
        addWarning(warnings, file.source, "license file is larger than the scan limit");
        continue;
      }
      const text = readFileSync(file.path, "utf8");
      for (const expression of licenseFileExpression(file.idName, text)) addDeclaration(declarations, expression, file.source);
    } catch {
      addWarning(warnings, file.source, "license file could not be read");
    }
  }
}

export function detectLicenses(root) {
  const declarations = [];
  const warnings = [];
  addLicenseFiles(root, declarations, warnings);
  addJsonManifest(root, "package.json", declarations, warnings);
  addJsonManifest(root, "composer.json", declarations, warnings);
  addTomlManifest(root, "Cargo.toml", new Set(["package"]), declarations, warnings);
  addTomlManifest(root, "pyproject.toml", new Set(["project", "tool.poetry"]), declarations, warnings);

  const identifiers = [...new Set(declarations.flatMap((d) => d.identifiers))];
  const licenses = identifiers.map((id) => {
    const known = LICENSES[id];
    return {
      id,
      category: known?.category ?? "unknown",
      summary: known?.summary ?? "No built-in summary is available for this identifier; review the license text.",
      review_required: !known || known.review_required === true || known.category !== "permissive",
    };
  });
  const reviewReasons = [];
  if (!declarations.length) reviewReasons.push("No supported license declaration was detected; inspect the repository license manually.");
  if (warnings.length) reviewReasons.push("One or more license sources could not be read or interpreted.");
  if (new Set(declarations.map((d) => d.expression)).size > 1) {
    reviewReasons.push("Different declarations were found; they may be dual licensing or inconsistent, so compare the source texts.");
  }
  if (declarations.some((d) => d.compound)) reviewReasons.push("A compound or non-simple license expression needs human review.");
  if (declarations.some((d) => d.exceptions.length)) reviewReasons.push("SPDX exception terms were found; verify their scope and applicability.");
  if (licenses.some((license) => license.category === "unknown")) {
    reviewReasons.push("An unknown or unsupported license identifier needs human review.");
  }
  if (licenses.some((license) => ["copyleft", "network-copyleft", "file-copyleft"].includes(license.category))) {
    reviewReasons.push("Copyleft or file-level copyleft terms were detected; review how the software is used and distributed.");
  }
  if (licenses.some((license) => license.id === "Apache-2.0")) {
    reviewReasons.push("Apache-2.0 includes patent and NOTICE terms; confirm they fit the intended use.");
  }

  const reviewRequired = reviewReasons.length > 0;
  return {
    status: !declarations.length ? "not_detected" : reviewRequired ? "review_required" : "recognized",
    review_required: reviewRequired,
    declarations: declarations.map(({ expression, identifiers: ids, exceptions, sources }) => ({ expression, identifiers: ids, exceptions, sources })),
    licenses,
    review_reasons: reviewReasons,
    warnings,
  };
}
