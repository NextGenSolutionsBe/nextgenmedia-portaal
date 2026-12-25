/**
 * electron-builder voor NGM Remote.
 *
 * Ondertekenen gebeurt enkel als de geheimen er zijn (GitHub Actions):
 * - macOS: CSC_LINK + CSC_KEY_PASSWORD (Developer ID Application, .p12 in base64),
 *   notariseren met APPLE_API_KEY (pad naar de .p8), APPLE_API_KEY_ID, APPLE_API_ISSUER.
 *   Zonder certificaat: ad-hoc ondertekend ('-'), niet genotariseerd.
 * - Windows: Azure Artifact Signing met AZURE_TENANT_ID, AZURE_CLIENT_ID,
 *   AZURE_CLIENT_SECRET, AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT,
 *   AZURE_CERT_PROFILE, AZURE_PUBLISHER_NAME. Zonder: niet ondertekend.
 *
 * macOS: één universal app (Apple silicon en Intel), dus één installer voor de
 * download in het portaal en één latest-mac.yml. Dat kan omdat de native modules
 * beide hebben: libnut-darwin is al een universal binary, koffi heeft een aparte
 * darwin_arm64 en darwin_x64 (die blijven allebei staan, koffi kiest zelf).
 */

const env = process.env
const PORTAAL = env.NGM_REMOTE_PORTAAL && /^https:\/\//.test(env.NGM_REMOTE_PORTAAL) ? env.NGM_REMOTE_PORTAAL : 'https://app.nextgenmedia.be'

const MAC_CERT = !!env.CSC_LINK
const NOTARISEREN = MAC_CERT && !!(env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)
const AZURE =
  !!(env.AZURE_TENANT_ID && env.AZURE_CLIENT_ID && env.AZURE_CLIENT_SECRET) &&
  !!(env.AZURE_SIGNING_ENDPOINT && env.AZURE_SIGNING_ACCOUNT && env.AZURE_CERT_PROFILE && env.AZURE_PUBLISHER_NAME)

/**
 * Zet op true zodra Apple de entitlement "Persistent Content Capture" toekende en
 * build/embedded.provisionprofile er staat (zie build/entitlements.mac.persistent-capture.plist).
 */
const ENTITLEMENTS_PERSISTENT = false

/** Andere platformen van koffi hoeven niet mee. */
const KOFFI_PLATFORMEN = [
  'darwin_arm64',
  'darwin_x64',
  'freebsd_arm64',
  'freebsd_ia32',
  'freebsd_x64',
  'linux_arm64',
  'linux_armhf',
  'linux_ia32',
  'linux_loong64',
  'linux_riscv64d',
  'linux_x64',
  'musl_arm64',
  'musl_x64',
  'openbsd_ia32',
  'openbsd_x64',
  'win32_arm64',
  'win32_ia32',
  'win32_x64',
]
const zonderKoffiBehalve = (houden) =>
  KOFFI_PLATFORMEN.filter((p) => !houden.includes(p)).map((p) => `!node_modules/koffi/build/koffi/${p}/**`)

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'be.nextgenmedia.remote',
  productName: 'NGM Remote',
  copyright: 'NextGen Agency BV',
  directories: { output: 'release', buildResources: 'build' },
  // Alle native modules zijn N-API met kant-en-klare binaries: niets opnieuw bouwen.
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  asar: true,
  // De app draagt de rechten voor scherm en bediening: een ander programma mag ze niet als kale Node starten.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    resetAdHocDarwinSignature: !MAC_CERT,
  },
  asarUnpack: ['**/*.node', 'node_modules/@nut-tree-fork/**', 'node_modules/koffi/build/**'],
  files: [
    'dist/**',
    'assets/**',
    'package.json',
    '!**/*.map',
    '!node_modules/koffi/{src,doc,vendor,lib}/**',
    '!node_modules/koffi/{CHANGELOG.md,README.md,indirect.js}',
    '!node_modules/@nut-tree-fork/*/{CHANGELOG.md,README.md,patch-packagename.js}',
    '!node_modules/@nut-tree-fork/*/build/Release/*.{exp,lib}',
    '!node_modules/koffi/build/koffi/*/*.{exp,lib}',
    // Wij vragen de rechten zelf; de rechtenmodule van libnut wordt niet gebruikt.
    '!node_modules/@nut-tree-fork/node-mac-permissions/**',
  ],
  protocols: [{ name: 'NGM Remote', schemes: ['ngm-remote'] }],
  // Nodig zodat latest.yml en latest-mac.yml gemaakt worden. Opladen doet scripts/upload-release.mjs.
  publish: [{ provider: 'generic', url: `${PORTAAL}/api/remote/updates` }],
  electronUpdaterCompatibility: '>=2.16',

  mac: {
    category: 'public.app-category.productivity',
    icon: 'build/icon.png',
    target: [
      { target: 'dmg', arch: ['universal'] },
      { target: 'zip', arch: ['universal'] },
    ],
    artifactName: 'NGM-Remote-${version}-mac.${ext}',
    // Elk koffi-bestand bestaat maar voor één architectuur en staat in beide builds: niet samenvoegen.
    x64ArchFiles: '**/node_modules/koffi/build/koffi/darwin_*/koffi.node',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: ENTITLEMENTS_PERSISTENT ? 'build/entitlements.mac.persistent-capture.plist' : 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    ...(ENTITLEMENTS_PERSISTENT ? { provisioningProfile: 'build/embedded.provisionprofile' } : {}),
    // Zonder certificaat ad-hoc ondertekenen: op Apple silicon start niets zonder handtekening.
    ...(MAC_CERT ? {} : { identity: '-' }),
    notarize: NOTARISEREN,
    extendInfo: {
      // Geen icoon in het Dock, enkel in de menubalk.
      LSUIElement: true,
      // App Nap uit: de agent moet bereikbaar blijven met het deksel open.
      NSAppSleepDisabled: true,
      NSScreenCaptureUsageDescription: 'NGM Remote deelt je scherm met je eigen gsm als je dat daar vraagt.',
    },
    files: [...zonderKoffiBehalve(['darwin_arm64', 'darwin_x64']), '!node_modules/@nut-tree-fork/libnut-win32/**'],
  },
  dmg: {
    artifactName: 'NGM-Remote-${version}-mac.${ext}',
    title: 'NGM Remote',
  },

  win: {
    icon: 'build/icon.png',
    target: [{ target: 'nsis', arch: ['x64'] }],
    artifactName: 'NGM-Remote-Setup-${version}.${ext}',
    files: [...zonderKoffiBehalve(['win32_x64']), '!node_modules/@nut-tree-fork/libnut-darwin/**'],
    ...(AZURE
      ? {
          azureSignOptions: {
            publisherName: env.AZURE_PUBLISHER_NAME,
            endpoint: env.AZURE_SIGNING_ENDPOINT,
            codeSigningAccountName: env.AZURE_SIGNING_ACCOUNT,
            certificateProfileName: env.AZURE_CERT_PROFILE,
          },
        }
      : {}),
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    runAfterFinish: true,
    createDesktopShortcut: false,
    createStartMenuShortcut: true,
    shortcutName: 'NGM Remote',
    deleteAppDataOnUninstall: false,
    artifactName: 'NGM-Remote-Setup-${version}.${ext}',
  },
}
