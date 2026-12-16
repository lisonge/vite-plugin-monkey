#!/usr/bin/env node

import { blue, cyan, green, magenta, red, reset, yellow } from 'kolorist';
import minimist from 'minimist';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import prompts from 'prompts';
import reactSwc from './react-swc.json' with { type: 'json' };

// Avoids autoconversion to number of the project name by defining that the args
// non associated with an option ( _ ) needs to be parsed as a string. See #4606
const argv = minimist<{
  t?: string;
  template?: string;
}>(process.argv.slice(2), { string: ['_'] });
const cwd = process.cwd();

type ColorFunc = (str: string | number) => string;
type Framework = {
  display: string;
  color: ColorFunc;
  variants: ReturnType<typeof variants>;
};

function variants(name: string, suffix = '') {
  return [
    { name, display: 'JavaScript' + suffix, color: yellow },
    { name: name + '-ts', display: 'TypeScript' + suffix, color: blue },
  ];
}

const FRAMEWORKS: Framework[] = [
  { display: 'Empty', color: yellow, variants: variants('empty') },
  { display: 'Vanilla', color: yellow, variants: variants('vanilla') },
  { display: 'Vue', color: green, variants: variants('vue') },
  {
    display: 'React',
    color: cyan,
    variants: [...variants('react'), ...variants('react-swc', ' + SWC')],
  },
  { display: 'Preact', color: magenta, variants: variants('preact') },
  { display: 'Svelte', color: red, variants: variants('svelte') },
  { display: 'Solid', color: red, variants: variants('solid') },
];

const TEMPLATES = FRAMEWORKS.flatMap((f) => f.variants.map((v) => v.name));

const defaultTargetDir = 'vite-project';

async function init() {
  const argTargetDir = formatTargetDir(argv._[0]);
  const argTemplate = argv.template || argv.t;
  const validTemplate = !!argTemplate && TEMPLATES.includes(argTemplate);

  let targetDir = argTargetDir || defaultTargetDir;
  const getProjectName = () =>
    targetDir === '.' ? path.basename(path.resolve()) : targetDir;

  let result: prompts.Answers<
    'projectName' | 'overwrite' | 'packageName' | 'framework' | 'variant'
  >;

  try {
    result = await prompts(
      [
        {
          type: argTargetDir ? null : 'text',
          name: 'projectName',
          message: reset('Project name:'),
          initial: defaultTargetDir,
          onState: (state) => {
            targetDir = formatTargetDir(state.value) || defaultTargetDir;
          },
        },
        {
          type: () =>
            !fs.existsSync(targetDir) || isEmpty(targetDir) ? null : 'confirm',
          name: 'overwrite',
          message: () =>
            (targetDir === '.'
              ? 'Current directory'
              : `Target directory "${targetDir}"`) +
            ` is not empty. Remove existing files and continue?`,
        },
        {
          type: (_, { overwrite }: { overwrite?: boolean }) => {
            if (overwrite === false) {
              throw new Error(red('✖') + ' Operation cancelled');
            }
            return null;
          },
          name: 'overwriteChecker',
        },
        {
          type: () => (isValidPackageName(getProjectName()) ? null : 'text'),
          name: 'packageName',
          message: reset('Package name:'),
          initial: () => toValidPackageName(getProjectName()),
          validate: (dir) =>
            isValidPackageName(dir) || 'Invalid package.json name',
        },
        {
          type: validTemplate ? null : 'select',
          name: 'framework',
          message:
            typeof argTemplate === 'string' && !validTemplate
              ? reset(
                  `"${argTemplate}" isn't a valid template. Please choose from below: `,
                )
              : reset('Select a framework:'),
          initial: 0,
          choices: FRAMEWORKS.map((framework) => ({
            title: framework.color(framework.display),
            value: framework,
          })),
        },
        {
          type: (framework: Framework) => (framework ? 'select' : null),
          name: 'variant',
          message: reset('Select a variant:'),
          choices: (framework: Framework) =>
            framework.variants.map(({ name, display, color }) => ({
              title: color(display),
              value: name,
            })),
        },
      ],
      {
        onCancel: () => {
          throw new Error(red('✖') + ' Operation cancelled');
        },
      },
    );
  } catch (cancelled: unknown) {
    console.log(
      cancelled instanceof Error ? cancelled.message : String(cancelled),
    );
    return;
  }

  // user choice associated with prompts
  const { overwrite, packageName, variant } = result;

  const root = path.join(cwd, targetDir);

  if (overwrite) {
    emptyDir(root);
  } else if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }

  // determine template
  const selected = variant || argTemplate!;
  const template = selected.replace('-swc', '');

  const pkgManager = process.env.npm_config_user_agent?.split('/')[0] || 'npm';

  console.log(`\nScaffolding project in ${root}...`);

  const templateDir = path.resolve(
    fileURLToPath(import.meta.url),
    '../..',
    `template-${template}`,
  );

  const skip = new Set([
    'package.json',
    'dist',
    'node_modules',
    'pnpm-lock.yaml',
    'package-lock.json',
  ]);

  const pkg = JSON.parse(
    fs.readFileSync(path.join(templateDir, 'package.json'), 'utf8'),
  );
  pkg.name = packageName || getProjectName();
  if (selected !== template) {
    delete pkg.devDependencies['@vitejs/plugin-react'];
    Object.assign(pkg.devDependencies, reactSwc.devDependencies);
    const filename = template.endsWith('-ts')
      ? 'vite.config.ts'
      : 'vite.config.js';
    skip.add(filename);
    const config = fs.readFileSync(path.join(templateDir, filename), 'utf8');
    fs.writeFileSync(
      path.join(root, filename),
      config.replace('@vitejs/plugin-react', '@vitejs/plugin-react-swc'),
    );
  }
  for (const file of fs.readdirSync(templateDir)) {
    if (skip.has(file)) continue;
    const target = file === '_gitignore' ? '.gitignore' : file;
    fs.cpSync(path.join(templateDir, file), path.join(root, target), {
      recursive: true,
    });
  }
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(pkg, null, 2) + '\n',
  );

  console.log(`\nDone. Now run:\n`);
  if (root !== cwd) {
    console.log(`  cd ${path.relative(cwd, root)}`);
  }
  switch (pkgManager) {
    case 'yarn':
      console.log('  yarn');
      console.log('  yarn dev');
      break;
    default:
      console.log(`  ${pkgManager} install`);
      console.log(`  ${pkgManager} run dev`);
      break;
  }
  console.log();
}

function formatTargetDir(targetDir: string | undefined) {
  return targetDir?.trim().replace(/\/+$/g, '');
}

function isValidPackageName(projectName: string) {
  return /^(?:@[a-z\d\-*~][a-z\d\-*._~]*\/)?[a-z\d\-~][a-z\d\-._~]*$/.test(
    projectName,
  );
}

function toValidPackageName(projectName: string) {
  return projectName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/^[._]/, '')
    .replace(/[^a-z\d\-~]+/g, '-');
}

function isEmpty(path: string) {
  const files = fs.readdirSync(path);
  return files.length === 0 || (files.length === 1 && files[0] === '.git');
}

function emptyDir(dir: string) {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const file of fs.readdirSync(dir)) {
    if (file === '.git') {
      continue;
    }
    fs.rmSync(path.resolve(dir, file), { recursive: true, force: true });
  }
}

init().catch((e) => {
  console.error(e);
});
