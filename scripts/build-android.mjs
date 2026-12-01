/* Android APK 构建脚本
   用法：
     node scripts/build-android.mjs debug      # 调试包（applicationId 带 .debug 后缀）
     node scripts/build-android.mjs release    # 正式包（需 android/keystore.properties）

   为什么需要这层包装而不是直接 `gradlew`：
   本机没有全局 Android SDK / Gradle / JAVA_HOME，工具链随项目放在 .toolchain/；
   环境变量必须在调用 gradle 之前设好，写在批处理里跨平台维护成本更高。
   换一台机器时只需把 .toolchain 换成该机自己的 SDK 路径即可。
*/
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const variant = process.argv[2] === 'release' ? 'release' : 'debug'
const task = variant === 'release' ? ':app:assembleRelease' : ':app:assembleDebug'

/* ---------- 工具链定位 ---------- */
const toolchain = path.join(root, '.toolchain')
const gradleBat = path.join(toolchain, 'gradle-8.9', 'bin', 'gradle.bat')
const sdkDir = path.join(toolchain, 'android-sdk')

/* Gradle user home 必须放在**工作区之外**。
   原因：工作区路径上被安全策略挂着一条
   `Everyone: Deny DeleteSubdirectoriesAndFiles` 的拒绝 ACE，
   Gradle 的 groovy-dsl 缓存需要在最后把临时工作区 rename 成不可变目录，
   在这个路径下会直接 "访问被拒绝"，构建报
   「Could not move temporary workspace ... to immutable location」。
   放到 LOCALAPPDATA 下不受该规则影响，依赖缓存仍从 .toolchain 复制/复用。 */
const gradleHome = path.join(
  process.env.LOCALAPPDATA || process.env.HOME || root,
  'moli-gradle'
)

/* JDK：优先项目内，其次常见安装位置，最后回落到 PATH 上的 java */
const jdkCandidates = [
  path.join(toolchain, 'jdk'),
  'C:\\Program Files\\Microsoft\\jdk-17.0.3.7-hotspot',
  'C:\\Program Files\\Java\\jdk-17',
  'C:\\Program Files\\Eclipse Adoptium\\jdk-17',
]
const javaHome = jdkCandidates.find((p) => p && existsSync(path.join(p, 'bin', 'java.exe')))

const missing = []
if (!existsSync(gradleBat)) missing.push(`Gradle: ${gradleBat}`)
if (!existsSync(sdkDir)) missing.push(`Android SDK: ${sdkDir}`)
if (!javaHome) missing.push('JDK 17（请设置 JAVA_HOME 或把 JDK 放到 .toolchain/jdk）')

if (missing.length) {
  console.error('缺少构建依赖：')
  missing.forEach((m) => console.error('  - ' + m))
  console.error('\n提示：本仓库默认使用 .toolchain/ 内的本地工具链。')
  console.error('若换机器，请安装 Android SDK + JDK 17，或把对应目录拷到 .toolchain/ 下。')
  process.exit(1)
}

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdkDir,
  ANDROID_SDK_ROOT: sdkDir,
  GRADLE_USER_HOME: gradleHome,
  // TMP 也要离开工作区：esbuild/javac 的中间产物在受限路径下会写失败
  TMP: path.join(gradleHome, 'tmp'),
  TEMP: path.join(gradleHome, 'tmp'),
}

console.log(`[moli] 构建 ${variant} 包`)
console.log(`  JAVA_HOME   = ${javaHome}`)
console.log(`  ANDROID_SDK = ${sdkDir}`)
console.log(`  GRADLE_HOME = ${gradleHome}`)

const child = spawn(gradleBat, ['-p', 'android', task, '--no-daemon', '--console=plain'], {
  cwd: root,
  env,
  stdio: 'inherit',
  // gradle.bat 是批处理，Windows 下必须经 shell 启动
  shell: true,
})

child.on('exit', (code) => {
  if (code === 0) {
    const apk = path.join(
      root,
      'android',
      'app',
      'build',
      'outputs',
      'apk',
      variant,
      variant === 'release' ? 'app-release.apk' : 'app-debug.apk'
    )
    console.log(`\n[moli] 构建完成：${apk}`)
  } else {
    console.error(`\n[moli] 构建失败（exit ${code}）`)
  }
  process.exit(code ?? 1)
})
