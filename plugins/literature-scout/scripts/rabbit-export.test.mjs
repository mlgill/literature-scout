import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRabbit } from "./rabbit-export.mjs";

test("manual exports keep dates and identifiers with the right papers, even across quoted lines", () => {
  const rows = parseRabbit(
    "csv",
    '\uFEFFTitle,Abstract,Year,DOI,Publication date,Revision date\r\n"One, ""two""","line one\nline two",2023,10.1234/demo,,2024-02-29\r\nAnother,,2021,,2021-04-01,\r\n',
  );
  assert.deepEqual(rows, [
    { title: 'One, "two"', abstract: "line one\nline two", year: "2023", doi: "10.1234/demo", revised: "2024-02-29" },
    { title: "Another", year: "2021", published: "2021-04-01" },
  ]);
  assert.deepEqual(
    parseRabbit(
      "csv",
      "Title,DOI,Authors,Year\nRecoverable,(missing DOI),(missing authors),(missing year)\nAnother,(missing DOI),A,2023",
    ),
    [{ title: "Recoverable" }, { title: "Another", authors: ["A"], year: "2023" }],
  );
  const ris = "TY  - JOUR\nTI  - One\nPY  - 2020///\nY1  - 2020/02/29/\nAU  - A\nAU  - B\nDO  - 10.1234/r\nER  -\n";
  assert.deepEqual(parseRabbit("ris", ris), [
    { title: "One", published: "2020-02-29", year: "2020", authors: ["A", "B"], doi: "10.1234/r" },
  ]);
  assert(parseRabbit("ris", ris.replace("2020///", "2020/11//"))[0].invalidFields);
  assert.equal(parseRabbit("ris", ris.replace("2020///", "2020/02//"))[0].published, "2020-02-29");
  const longAuthor = "@article{f,title={Fixture},author={Example," + " ".repeat(65536) + "A and Example, B}}";
  assert.deepEqual(parseRabbit("bibtex", longAuthor)[0].authors, ["Example, A", "Example, B"]);
  const bib = '@misc{k,title={A {nested} title},year=2024,eprint="2401.12345v3",archivePrefix={arXiv}}';
  assert.deepEqual(parseRabbit("bibtex", bib), [{ title: "A {nested} title", arxiv: "2401.12345v3", year: "2024" }]);
  assert.throws(() => parseRabbit("ris", ris + "TY  - JOUR\nTI  - Incomplete"));
  assert(parseRabbit("ris", ris.replace("ER  -", "DO  - 10.1234/other\nER  -"))[0].invalidFields);
  assert(parseRabbit("csv", "Title,Date\nA,2025-02-29")[0].invalidFields);
  assert.throws(() => parseRabbit("bibtex", bib + "@article{a,title={Unclosed}"));
});
