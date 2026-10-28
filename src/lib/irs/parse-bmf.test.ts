import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BMF_COLUMNS, collectBmfRows, parseBmfFile, parseBmfString, toBmfRow } from './parse-bmf';

const HEADER = BMF_COLUMNS.join(',');
const NWS =
  '770406042,NEW WEST SYMPHONY ASSOCIATION,,2100 E THOUSAND OAKS BLVD STE D,THOUSAND OAKS,CA,91362-2914,0000,03,3,1000,199601,1,16,995090000,1,01,202412,5,6,01,0,12,677180,1917653,1916153,A680,';
const SV =
  '392204612,STARTUP VENTURA,,101 N ASHWOOD AVE APT 1012,VENTURA,CA,93003-1857,0000,03,3,2000,202507,1,15,000000000,1,01,202606,0,0,02,0,06,0,0,0,S20,';
const QUOTED =
  '941569122,"WAYMAKERS,INCORPORATED",% REV DALE MOWRY,1250 N 8TH ST,FRESNO,CA,93703-4205,0000,03,3,7000,196409,1,10,001000000,5,01,,0,0,06,0,12,,,,,';

describe('parseBmfString', () => {
  it('yields one typed row per line with every column as a string', async () => {
    const rows = await collectBmfRows(parseBmfString(`${HEADER}\n${NWS}\n${SV}\n`));
    expect(rows).toHaveLength(2);
    expect(rows[0].EIN).toBe('770406042');
    expect(rows[0].NAME).toBe('NEW WEST SYMPHONY ASSOCIATION');
    expect(rows[0].ZIP).toBe('91362-2914');
    expect(rows[0].REVENUE_AMT).toBe('1916153');
    expect(rows[0].SORT_NAME).toBe('');
    expect(rows[1].REVENUE_AMT).toBe('0');
    expect(rows[1].FILING_REQ_CD).toBe('02');
    for (const column of BMF_COLUMNS) expect(typeof rows[1][column]).toBe('string');
  });

  it('tolerates a byte order mark, quoted commas and padding', async () => {
    const csv = `﻿${HEADER}\n${QUOTED}\n  392204612 , STARTUP VENTURA ,,101 N ASHWOOD AVE APT 1012,VENTURA,CA,93003-1857,0000,03,3,2000,202507,1,15,000000000,1,01,202606,0,0,02,0,06,0,0,0,S20,\n`;
    const rows = await collectBmfRows(parseBmfString(csv));
    expect(rows[0].EIN).toBe('941569122');
    expect(rows[0].NAME).toBe('WAYMAKERS,INCORPORATED');
    expect(rows[0].ICO).toBe('% REV DALE MOWRY');
    expect(rows[1].EIN).toBe('392204612');
    expect(rows[1].NAME).toBe('STARTUP VENTURA');
  });

  it('fills columns a shorter header lacks with empty strings', async () => {
    const rows = await collectBmfRows(
      parseBmfString('EIN,NAME,CITY,STATE,ZIP\n1,ORG,OJAI,CA,93023\n'),
    );
    expect(rows[0].EIN).toBe('1');
    expect(rows[0].NTEE_CD).toBe('');
    expect(rows[0].SUBSECTION).toBe('');
  });

  it('rejects a file whose header lacks a required column', async () => {
    await expect(collectBmfRows(parseBmfString('EIN,NAME\n1,ORG\n'))).rejects.toThrow(
      /missing required columns: CITY, STATE, ZIP/,
    );
  });

  it('skips blank lines', async () => {
    const rows = await collectBmfRows(parseBmfString(`${HEADER}\n\n${SV}\n\n`));
    expect(rows).toHaveLength(1);
  });
});

describe('toBmfRow', () => {
  it('coerces non-string values and nulls', () => {
    const row = toBmfRow({ EIN: 123, NAME: null, CITY: undefined });
    expect(row.EIN).toBe('123');
    expect(row.NAME).toBe('');
    expect(row.CITY).toBe('');
  });
});

describe('parseBmfFile', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-bmf-'));
    await writeFile(path.join(dir, 'eo_ca.csv'), `${HEADER}\n${NWS}\n${SV}\n`, 'utf8');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('streams rows from disk', async () => {
    const eins: string[] = [];
    for await (const row of parseBmfFile(path.join(dir, 'eo_ca.csv'))) eins.push(row.EIN);
    expect(eins).toEqual(['770406042', '392204612']);
  });

  it('rejects when the file does not exist', async () => {
    await expect(collectBmfRows(parseBmfFile(path.join(dir, 'missing.csv')))).rejects.toThrow();
  });
});
