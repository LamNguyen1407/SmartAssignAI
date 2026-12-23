import { HttpException } from '@nestjs/common';
import {
  COMPILE_COMMAND_MAX_LENGTH,
  CompileCommandError,
  parseCompileCommand,
  requireCompileCommand,
  splitArgs,
} from './compile-command';

describe('splitArgs', () => {
  it('splits on whitespace and keeps quoted text together', () => {
    expect(splitArgs(`  a\t'b c' "d e"f '' \n`)).toEqual([
      'a',
      'b c',
      'd ef',
      '',
    ]);
    expect(splitArgs('')).toEqual([]);
  });

  it.each([`a 'b`, `a "b`])('rejects the unclosed quote in %s', (text) => {
    expect(() => splitArgs(text)).toThrow(CompileCommandError);
  });

  // shlex của runner hiểu `\` là ký tự thoát; ở đây không hỗ trợ nên từ chối thay vì tách khác đi.
  it('rejects a backslash anywhere, even inside single quotes', () => {
    expect(() => splitArgs('a\\ b')).toThrow(CompileCommandError);
    expect(() => splitArgs('"a\\"')).toThrow(CompileCommandError);
    expect(() => splitArgs(`'a\\b'`)).toThrow(CompileCommandError);
  });
});

describe('parseCompileCommand', () => {
  // Bảng C7 (hợp đồng M4), dùng chung với bản Python của runner.
  it.each([
    [
      'g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp',
      'charging',
    ],
    ['g++ -o driver driver.cpp charging.cpp', 'driver'],
    [
      'g++ -Iinclude -DNDEBUG -DMAX_SLOTS=10 -pedantic -pthread -g -fno-elide-constructors -o a a.cpp -lm',
      'a',
    ],
    [
      'g++ -std=gnu++20 -O0 -Wno-unused-parameter -Werror=return-type -o a a.cpp',
      'a',
    ],
  ])('accepts %s', (command, output) => {
    expect(parseCompileCommand(command)).toEqual({
      argv: command.split(' '),
      output,
    });
  });

  it.each([
    ['clang++ -o a a.cpp'],
    ['g++ a.cpp'],
    ['g++ -o a -o b a.cpp'],
    ['g++ -o ../a a.cpp'],
    ['g++ -o a a.cpp; rm -rf /'],
    ['g++ -o a $(cat x).cpp'],
    ['g++ -o a /etc/passwd'],
    ['g++ -fplugin=x.so -o a a.cpp'],
    ['g++ @opts -o a a.cpp'],
    ['g++ --specs=x -o a a.cpp'],
    ['g++ -iplugindir=x -o a a.cpp'],
    ['g++ -oa a.cpp'],
    ['g++ --output=b -o a a.cpp'],
    ['g++ -o -c a.cpp'],
    ['g++ -o . a.cpp'],
    ['g++ --prefix=./tools/ -o a a.cpp'],
    ['g++ -Wl,-plugin,./x.so -o a a.cpp'],
    ['g++ -Xlinker -plugin -o a a.cpp'],
    ['g++ -I/etc -o a a.cpp'],
    ['g++ -include/etc/passwd -o a a.cpp'],
    ['g++ -MD -MF/tmp/x -o a a.cpp'],
    ['g++ -fdump-tree-all=/tmp/x -o a a.cpp'],
    ['g++ -c -o a a.cpp'],
    // Ngoài bảng C7.
    ['g++ -B. -o a a.cpp'],
    ['g++ - -o a a.cpp'],
    ['g++ -I -o a a.cpp'],
    ['g++ -I../x -o a a.cpp'],
    ["g++ -o a 'a.cpp"],
    ["g++ -o 'my prog' a.cpp"],
    ['g++ a.cpp -o'],
    [''],
  ])('rejects %s', (command) => {
    expect(() => parseCompileCommand(command)).toThrow(CompileCommandError);
  });

  it('accepts 64 tokens and rejects 65', () => {
    const command = (tokens: number) =>
      `g++ -o a${' a.cpp'.repeat(tokens - 3)}`;
    expect(parseCompileCommand(command(64)).argv).toHaveLength(64);
    expect(() => parseCompileCommand(command(65))).toThrow(CompileCommandError);
  });

  it('accepts 2000 characters and rejects 2001', () => {
    const command = (length: number) => 'g++ -o a '.padEnd(length, 'x');
    expect(COMPILE_COMMAND_MAX_LENGTH).toBe(2000);
    expect(parseCompileCommand(command(2000)).output).toBe('a');
    expect(() => parseCompileCommand(command(2001))).toThrow(
      CompileCommandError,
    );
  });
});

describe('requireCompileCommand', () => {
  it('returns the trimmed command', () => {
    expect(requireCompileCommand('  g++ -o a a.cpp \n')).toBe('g++ -o a a.cpp');
  });

  it('answers 400 invalid_compile_command', () => {
    expect.assertions(3);
    try {
      requireCompileCommand('g++ a.cpp');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(400);
      expect(error.getResponse().code).toBe('invalid_compile_command');
    }
  });
});
