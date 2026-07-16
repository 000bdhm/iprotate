const fs = require('fs');
const path = require('path');

class Logger {
  constructor(filePath) {
    this.filePath = filePath;
    this.stream = null;

    if (filePath) {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.stream = fs.createWriteStream(filePath, { flags: 'a' });
    }
  }

  log(entry) {
    const line = JSON.stringify(entry) + '\n';

    if (this.stream) {
      this.stream.write(line);
    }

    if (process.env.IPROTATE_DEBUG) {
      process.stdout.write(`[LOG] ${line}`);
    }
  }

  close() {
    if (this.stream) {
      this.stream.end();
    }
  }
}

module.exports = { Logger };
