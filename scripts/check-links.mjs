#!/usr/bin/env node
// Checks the docs' internal links and the pt-br heading anchors.
//
// 1. Every internal link (`/en/...`, `/pt-br/...`, `#...`) in an .mdx page
//    resolves to an existing page and, when it has a fragment, to a heading
//    anchor on that page.
// 2. Every pt-br heading carries an explicit `{#id}` equal to the anchor of
//    the matching en heading (same position in the page).
//
// Run from the repo root: `node scripts/check-links.mjs`. Exits 1 on any problem.
// `mint broken-links` cannot do this here: it reports every internal link of
// this two-language site as broken, valid or not.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const LANGS = ['en', 'pt-br']
const FENCE = /```[\s\S]*?```/g
const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*$/gm
const EXPLICIT = /\s*\{#([^}]+)\}\s*$/

function listMdx(dir) {
    const out = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) out.push(...listMdx(path))
        else if (entry.name.endsWith('.mdx')) out.push(path)
    }
    return out
}

/** GitHub-style slug: lowercase, punctuation dropped, each space a hyphen. */
function slug(text) {
    return text
        .trim()
        .toLowerCase()
        .replace(/`/g, '')
        .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
        .replace(/ /g, '-')
}

function readPage(path) {
    return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

/** Anchors of a page's headings, in order; duplicates get `-1`, `-2`, ... */
function headings(path) {
    const text = readPage(path).replace(FENCE, '')
    const seen = new Map()
    const out = []
    for (const match of text.matchAll(HEADING)) {
        const explicit = EXPLICIT.exec(match[2])
        if (explicit) {
            out.push({ anchor: explicit[1], explicit: true, line: match[0] })
            continue
        }
        const base = slug(match[2])
        const count = seen.get(base) ?? 0
        seen.set(base, count + 1)
        out.push({ anchor: count === 0 ? base : `${base}-${count}`, explicit: false, line: match[0] })
    }
    return out
}

const anchorCache = new Map()
function anchors(path) {
    if (!anchorCache.has(path)) {
        const set = new Set(headings(path).map((h) => h.anchor))
        const raw = readPage(path)
        for (const m of raw.matchAll(/<ParamField (?:path|query|body)="([^"]+)"/g)) set.add(slug(m[1]))
        for (const m of raw.matchAll(/\bid="([^"]+)"/g)) set.add(m[1])
        anchorCache.set(path, set)
    }
    return anchorCache.get(path)
}

const problems = []
const pages = LANGS.flatMap((lang) => (existsSync(lang) ? listMdx(lang) : []))

const LINK = /(?:\]\(|href=")(\/(?:en|pt-br)\/[^)#"\s]*|#)([^)"\s]*)/g
for (const page of pages) {
    const text = readPage(page).replace(FENCE, '')
    for (const [, target, rest] of text.matchAll(LINK)) {
        const local = target === '#'
        const file = local ? page : `${target.slice(1)}.mdx`
        const fragment = local ? rest : rest.startsWith('#') ? rest.slice(1) : ''
        const shown = local ? `#${fragment}` : target + rest
        if (!existsSync(file)) {
            problems.push(`${page}: link to a missing page: ${shown}`)
        } else if (fragment && !anchors(file).has(fragment)) {
            problems.push(`${page}: link to a missing anchor: ${shown}`)
        }
    }
}

for (const enPage of listMdx('en')) {
    const ptPage = join('pt-br', enPage.slice('en/'.length)).replace(/\\/g, '/')
    if (!existsSync(ptPage)) {
        problems.push(`${enPage}: no pt-br mirror at ${ptPage}`)
        continue
    }
    const en = headings(enPage)
    const pt = headings(ptPage)
    if (en.length !== pt.length) {
        problems.push(`${ptPage}: ${pt.length} headings, ${enPage} has ${en.length}`)
        continue
    }
    en.forEach((heading, i) => {
        if (!pt[i].explicit || pt[i].anchor !== heading.anchor) {
            problems.push(`${ptPage}: "${pt[i].line}" needs {#${heading.anchor}}`)
        }
    })
}

for (const problem of problems) console.log(problem)
console.log(problems.length === 0 ? `ok: ${pages.length} pages` : `${problems.length} problem(s)`)
process.exit(problems.length === 0 ? 0 : 1)
