import { tr, message as localized } from './i18n'
const ERROR_MESSAGES: Record<string, string> = {
  get INVALID_DIR_NAME() { return tr("目录名无效：只能使用小写字母、数字和连字符，且不能包含路径分隔符。") },
  get FRAMEWORK_NOT_FOUND() { return tr("找不到该 Agent Framework，请检查设置中的路径。") },
  get TARGET_EXISTS() { return tr("目标位置已存在同名 Skill。") },
  get SKILL_FILE_CHANGED() { return tr("文件已变化，请关闭差异窗口后重新比较。") },
  get SKILL_NOT_FOUND() { return tr("找不到该 Skill，它可能已被移动或删除。") },
  get NO_SKILL_FOUND() { return tr("没有找到包含 SKILL.md 的 Skill。") },
  get SOURCE_EQUALS_TARGET() { return tr("不能把 Skill 安装到它自己所在的目录。") },
  get SOURCE_TARGET_OVERLAP() { return tr("源目录与目标目录不能互相包含。") },
  get ARCHIVE_NOT_FOUND() { return tr("找不到该归档记录。") },
  get PROMPT_NOT_FOUND() { return tr("找不到该 Prompt。") },
  get REVISION_NOT_FOUND() { return tr("找不到该历史版本。") },
  get INVALID_CATEGORY_NAME() { return tr("分类名称不能为空。") },
  get BACKUP_INVALID() { return tr("备份文件无效或已损坏。") },
  get BACKUP_UNSUPPORTED_VERSION() { return tr("该备份由更高版本的 Quill 创建，请先升级。") },
  get BACKUP_ARCHIVE_UNSAFE() { return tr("备份中包含不安全的路径，已中止恢复。") },
  get BACKUP_TOO_LARGE() { return tr("备份内容过大，已中止。可取消“包含已安装 Skill”后重试。") },
  get BACKUP_DB_INVALID() { return tr("备份中的数据库无法通过完整性检查，已中止恢复。") },
  get BACKUP_INVALID_PATH() { return tr("归档目录路径无效，已中止恢复。") },
  get BACKUP_SOURCE_MISSING() { return tr("找不到备份文件。") },
  get HEALTH_FIX_UNAVAILABLE() { return tr("该问题无法自动修复，已重新检查。") },
  get HEALTH_FIX_FAILED() { return tr("修复失败，请检查文件权限或手动处理。") },
  get UPDATE_STALE() { return tr("检查后文件或来源已变化，已停止更新。请重新检查。") },
  get UPDATE_PROTECTED() { return tr("目录包含链接、Git 数据或归档信息，已跳过以保护原文件。") },
  get UPDATE_LIMIT() { return tr("本次预览超过 512 MiB，已跳过该项。") },
  get GITHUB_URL_INVALID() { return tr("链接无效。请粘贴 github.com 仓库或 /tree/ 目录链接。") },
  get GITHUB_REPO_NOT_FOUND() { return tr("找不到该仓库或分支，也可能是私有仓库。") },
  get GITHUB_RATE_LIMITED() { return tr("GitHub 请求过于频繁，请稍后再试。") },
  get GITHUB_DOWNLOAD_FAILED() { return tr("下载仓库失败，请检查网络后重试。") },
  get GITHUB_TOO_LARGE() { return tr("仓库文件过大，已中止下载或解压。") },
  get GITHUB_ARCHIVE_UNSAFE() { return tr("仓库压缩包中包含不安全的路径，已中止。") },
  get GITHUB_NO_SKILLS() { return tr("没有在该链接下找到包含 SKILL.md 的 Skill。") },
  get GITHUB_SESSION_EXPIRED() { return tr("预览已过期，请重新获取仓库内容。") },
  get GITHUB_NO_FRAMEWORK() { return tr("请至少选择一个目标 Framework。") },
  get GITHUB_INVALID_REQUEST() { return tr("请求无效，请重新获取仓库预览。") }
}

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

export function formatError(error: unknown, fallback = tr("操作失败，请重试。")): string {
  const raw = rawMessage(error)
  const restoreMarker = 'RESTORE_FAILED:'
  const restoreIndex = raw.indexOf(restoreMarker)
  if (restoreIndex >= 0) {
    const snapshot = raw.slice(restoreIndex + restoreMarker.length).trim()
    return tr("恢复失败，已停止。恢复前的数据保存在：\n{0}", snapshot)
  }
  for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
    if (raw.includes(code)) return message
  }
  return localized(raw.trim()) || fallback
}

export function showError(error: unknown, fallback?: string): void {
  alert(formatError(error, fallback))
}
