#!/usr/bin/env node
'use strict';

const { buildProgram } = require('../src/cli');

buildProgram()
  .parseAsync(process.argv)
  .catch(error => {
    const message = error && error.message ? error.message : String(error);
    process.stderr.write(`iprotate: ${message}\n`);
    process.exitCode = 1;
  });
