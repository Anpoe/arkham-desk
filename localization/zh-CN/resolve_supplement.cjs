const fs = require("fs"),
  read = (p) => JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
const indices = [
  "data/class/index.json",
  "data/class/fluff-index.json",
  "data/spells/index.json",
];
const paths = indices.flatMap((p) =>
  Object.values(read(p)).map((x) => p.slice(0, p.lastIndexOf("/") + 1) + x),
);
paths.push(
  ..."backgrounds races feats optionalfeatures charcreationoptions rewards psionics languages fluff-languages recipes fluff-recipes conditionsdiseases variantrules actions items-base items magicvariants vehicles books adventures fluff-backgrounds fluff-races fluff-feats fluff-items"
    .split(" ")
    .map((x) => "data/" + x + ".json"),
  "data/book/book-xphb.json",
  "data/generated/gendata-spell-source-lookup.json",
  ...indices,
);
const docs = [...new Set(paths)].map((path) => ({
  repository: "5etools-cn",
  path,
  revision: "709264082cdd627a7b8cbf29fb79545d30d9b0d5",
  body: read(path),
}));
const { entries, diagnostics } =
  require("./parser/parser").parseDocuments(docs);
fs.writeFileSync(
  "resolved.json",
  JSON.stringify(
    entries.map((e) => [
      decodeURIComponent(e.id).split("|")[1],
      e.kind,
      e.resolvedRaw,
      e.description,
      e.fields,
      e.source,
      e.sourceName,
    ]),
  ),
);
