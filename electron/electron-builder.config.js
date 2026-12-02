// Конфигурация сборки с двумя вариантами: GPU и CPU.
//
//   $env:BUILD_VARIANT='gpu'; npx electron-builder --config electron-builder.config.js --win --x64
//   $env:BUILD_VARIANT='cpu'; npx electron-builder --config electron-builder.config.js --win --x64
//
// Отличия:
//   gpu — сервис из dist\gigaam_service (PyTorch с CUDA), канал обновлений latest;
//   cpu — сервис из dist-cpu\gigaam_service (PyTorch CPU), канал обновлений cpu.
//
// Канал задаёт имя файла обновлений: latest.yml или cpu.yml, и записывается в
// app-update.yml внутри приложения. Поэтому каждая сборка обновляется со своего
// канала и не пытается поставить вариант с другим устройством.

const pkg = require('./package.json');

const variant = (process.env.BUILD_VARIANT || 'gpu').toLowerCase();
if (variant !== 'gpu' && variant !== 'cpu') {
  throw new Error(`Неизвестный BUILD_VARIANT: ${variant}`);
}
const isCpu = variant === 'cpu';
const build = JSON.parse(JSON.stringify(pkg.build));
const serviceFrom = process.env.SERVICE_FROM
  || (isCpu ? '../dist-cpu/gigaam_service/' : '../dist/gigaam_service/');

build.extraResources = build.extraResources.map((item) => {
  if (item.to !== 'gigaam_service/') return item;
  return { ...item, from: serviceFrom };
});

build.extraMetadata = { ...(build.extraMetadata || {}), buildVariant: variant };

// Имя exe только латиницей: установщик (nsProcess/WM_CLOSE) не умеет
// находить и закрывать процессы с кириллическим именем, из-за чего апдейт
// «поверх» зависал с «Не удалось закрыть Транскрибатор».
build.executableName = 'Transcriptor';

build.publish = {
  ...build.publish,
  channel: isCpu ? 'cpu' : 'latest',
};

build.nsis = {
  ...build.nsis,
  // Имя без версии: обновляется тот же файл, не нужно загружать две копии
  // (версия внутри установщика и в latest.yml / cpu.yml).
  artifactName: isCpu
    ? 'Transcriptor-CPU-Setup.exe'
    : 'Transcriptor-GPU-Setup.exe',
};

module.exports = build;
