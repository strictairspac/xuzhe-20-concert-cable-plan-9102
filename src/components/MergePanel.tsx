import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { evaluateWithMerge } from '../domain/analysis'
import { selectConflicts } from '../domain/merge'
import { scenarios } from '../domain/controls'
import { sampleSurveyFiles } from '../domain/sampleSurvey'
import type { RawSurveyFile } from '../domain/survey'
import type { MergeSession } from '../core/types'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'

type StagedFile = { name: string; text: string; source: 'pick' | 'sample' }

function timeShort(value: string) {
  try {
    return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
  } catch {
    return ''
  }
}

export default function MergePanel() {
  const { items, junctions, capacityReports, verdicts, mergeSessions, runs, role } = useWorkspace()
  const [staged, setStaged] = useState<StagedFile[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resultSessionId, setResultSessionId] = useState('')
  const [verdictInputs, setVerdictInputs] = useState<Record<string, string>>({})
  const [reconnectFeedback, setReconnectFeedback] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const canWrite = role !== 'reader'

  const conflicts = useMemo(
    () => selectConflicts({ capacityReports, verdicts }),
    [capacityReports, verdicts],
  )
  const pendingConflicts = conflicts.filter(conflict => !conflict.verdict)
  const parameters = runs[0]?.parameters ?? scenarios[0].values

  // 实时“避核演算”预览：待核槽段回避，其余合并改动照常参与
  const preview = useMemo(
    () => evaluateWithMerge(items, parameters, { junctions, reports: capacityReports, verdicts }),
    [items, parameters, junctions, capacityReports, verdicts],
  )

  const resultSession = mergeSessions.find(session => session.id === resultSessionId)
    ?? [...mergeSessions].find(session => session.status === 'applied')
  const readySessions = mergeSessions.filter(session => session.status === 'ready')

  async function pickFiles(fileList: FileList | null) {
    if (!fileList?.length) return
    setError('')
    setNotice('')
    const incoming: StagedFile[] = []
    for (const file of Array.from(fileList)) {
      if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
        setError(`「${file.name}」不是 JSON 文件，请选择两组测绘各自带回的 .json 文件。`)
        continue
      }
      incoming.push({ name: file.name, text: await file.text(), source: 'pick' })
    }
    setStaged(previous => {
      const existingKeys = new Set(previous.map(file => file.name + '::' + file.text))
      const next = [...previous]
      for (const file of incoming) {
        const key = file.name + '::' + file.text
        if (!existingKeys.has(key)) { next.push(file); existingKeys.add(key) }
      }
      return next
    })
    if (fileInput.current) fileInput.current.value = ''
  }

  function loadSamples() {
    const samples = sampleSurveyFiles()
    setStaged(samples.map(file => ({ ...file, source: 'sample' as const })))
    setError('')
    setNotice('已填入内置的「测绘带回-甲组.json」「测绘带回-乙组.json」两份示例，覆盖同槽不同米数接点与容量冲突。')
  }

  async function runMerge() {
    if (!staged.length) {
      setError('请先选择两组测绘文件，或点击“载入两组示例”。')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const prepared = workspace.prepareMerge(staged as RawSurveyFile[])
      if (prepared.error || !prepared.session) {
        setError(prepared.error ?? '合并未能开始，请检查文件内容。')
        return
      }
      const applyError = workspace.applyMerge(prepared.session.id)
      if (applyError) {
        setError(applyError)
        setResultSessionId(prepared.session.id)
        return
      }
      setResultSessionId(prepared.session.id)
      const plan = prepared.session.plan
      setNotice(
        `合并完成：原槽匹配 ${plan.summary.traysMatched} 条、新增槽段 ${plan.summary.traysAdded} 条、`
        + `接点 ${plan.summary.junctionsAdded + plan.summary.junctionsMerged} 处（新增 ${plan.summary.junctionsAdded}）、`
        + `线路 ${plan.summary.linesAdded} 条、容量报数 ${plan.summary.reportsAdded} 份；`
        + `${plan.summary.conflicts} 个槽段容量不一致，已留双份报数并标记待核。`,
      )
      setStaged([])
    } finally {
      setBusy(false)
    }
  }

  function retrySession(session: MergeSession) {
    setError('')
    setNotice('')
    const applyError = workspace.applyMerge(session.id)
    if (applyError) {
      setError(applyError)
      return
    }
    setResultSessionId(session.id)
    setNotice('重试完成：合并按稳定键幂等写入，槽段与接点没有重复创建。')
  }

  function chooseReport(segmentKey: string, reportId: string) {
    const error = workspace.adjudicate(segmentKey, { reportId })
    if (error) { setError(error); return }
    const conflict = conflicts.find(item => item.segmentKey === segmentKey)
    const report = conflict?.reports.find(item => item.id === reportId)
    setError('')
    setReconnectFeedback('')
    setNotice(`槽段 ${segmentKey} 已按${report?.teamName ? '「' + report.teamName + '」' : ''}报数核定为 ${report?.value ?? ''} 根，两份原始报数仍保留；搁置线路现在可以接回。`)
  }

  function verifyManual(segmentKey: string) {
    const raw = verdictInputs[segmentKey]
    const value = Number(raw)
    const error = workspace.adjudicate(segmentKey, { value })
    if (error) { setError(error); return }
    setError('')
    setReconnectFeedback('')
    setNotice(`槽段 ${segmentKey} 已核定容量为 ${value} 根，待核标记解除；可点击“接回搁置线路”重新演算。`)
  }

  function runAvoidance() {
    setError('')
    const error = workspace.run(parameters, '合并后避核演算', items.map(item => item.id))
    if (error) setError(error)
    else setNotice('已按当前合并结果保存一份避核演算，待核槽段未参与路径分配。')
  }

  function reconnect() {
    setError('')
    setReconnectFeedback('')
    const priorShelved = new Set((workspace.state().runs[0]?.shelved ?? []).map(line => line.id))
    const result = workspace.reconnect()
    if (result.error) { setError(result.error); return }
    const run = workspace.state().runs[0]
    const remaining = run?.shelved ?? []
    const reconnectedNames = run?.result.findings
      .filter(finding => finding.tone === 'good' && priorShelved.has(finding.id))
      .map(finding => finding.title) ?? []
    if (remaining.length) {
      setReconnectFeedback(`接回演算已生成：仍有 ${remaining.length} 条线路被其他待核槽段搁置，请继续核定。`)
    } else if (reconnectedNames.length) {
      setReconnectFeedback(`已接回 ${reconnectedNames.length} 条搁置线路：${reconnectedNames.join('、')}。线路记录原样保留，无需再录。`)
    } else {
      const assigned = run?.result.findings.filter(finding => finding.tone === 'good').length ?? 0
      setReconnectFeedback(`核定后的接回演算已生成，${assigned} 条线路完成分配，可前往路径分配或布线交接查看。`)
    }
  }

  const plan = resultSession?.plan

  return <section className="panel merge-panel" data-testid="merge-panel" aria-labelledby="merge-heading">
    <div className="merge-head">
      <div>
        <h2 id="merge-heading">两组测绘文件合并</h2>
        <p>两组拿同一版线槽图离线测绘，各自带回 JSON。在此选择两份文件合并：同一条原槽不同米数的接点两处都保留，线路接到各自标的米数；同一槽段容量报数不一致时双份留档、标记待核，演算自动避开。</p>
      </div>
      <StatusPill tone={pendingConflicts.length ? 'warn' : 'good'} data-testid="merge-status-pill">
        {pendingConflicts.length ? `${pendingConflicts.length} 个槽段待核` : '合并数据已可用'}
      </StatusPill>
    </div>

    {!canWrite && <p className="feedback" role="alert">当前是访客身份，只能查看合并结果；切换到录入员后可导入文件、核定容量与接回线路。</p>}

    <div className="merge-import">
      <label className="dropzone" data-testid="merge-dropzone">
        <input ref={fileInput} type="file" accept=".json,application/json" multiple
          data-testid="survey-file-input" aria-label="选择两组离线测绘带回的 JSON 文件"
          onChange={event => void pickFiles(event.target.files)} />
        <span className="dropzone-text">
          <strong>选择甲组、乙组带回的测绘文件</strong>
          <small>支持一次多选两个 .json，也可以分两次选择；文件需为同一版图的测绘导出。</small>
        </span>
      </label>
      <div className="merge-import-actions">
        <Button onClick={loadSamples} data-testid="load-samples-button">载入两组示例文件</Button>
        <Button primary onClick={() => void runMerge()} disabled={!canWrite || busy || !staged.length} data-testid="merge-button">
          {busy ? '正在合并…' : '合并带回文件'}
        </Button>
      </div>
      {staged.length > 0 && <ul className="staged-files" data-testid="staged-files">
        {staged.map((file, index) => <li key={file.name + index}>
          <span className="file-icon" aria-hidden="true">JSON</span>
          <span className="file-name" title={file.name}>{file.name}</span>
          {file.source === 'sample' && <StatusPill tone="neutral">示例</StatusPill>}
          <Button className="small-button" aria-label={'移除 ' + file.name} onClick={() => setStaged(previous => previous.filter((_, i) => i !== index))}>移除</Button>
        </li>)}
      </ul>}
      {error && <p className="feedback" role="alert" data-testid="merge-error">{error}</p>}
      {notice && !error && <p className="merge-notice" role="status" data-testid="merge-feedback">{notice}</p>}
    </div>

    {readySessions.length > 0 && <div className="resume-card" data-testid="merge-resume">
      <h3>有中途退出的合并会话</h3>
      <p>合并方案已保存在本浏览器（{readySessions.length} 个待完成）。重试会按稳定键续跑，不会重复建槽或接点。</p>
      <div className="actions">
        {readySessions.map(session => <Button key={session.id} primary
          data-testid={'merge-retry-' + session.id}
          onClick={() => retrySession(session)}>重试合并（{session.plan.files.length} 个文件）</Button>)}
      </div>
    </div>}

    {plan && resultSession?.status === 'applied' && <div className="merge-result" data-testid="merge-result">
      <div className="merge-result-head">
        <h3>合并明细</h3>
        <StatusPill tone="good">已写入 · 幂等可重试</StatusPill>
        <Button className="small-button" onClick={() => resultSession && retrySession(resultSession)} data-testid="merge-retry-button">再跑一次幂等校验</Button>
      </div>
      <ul className="merge-file-list">
        {plan.files.map(file => <li key={file.fingerprint}>
          <strong>{file.teamName}</strong><span>{file.name}</span><small>图版 {plan.drawingVersion} · 指纹 {file.fingerprint.slice(0, 14)}</small>
        </li>)}
      </ul>
      {plan.summary.warnings.length > 0 && <ul className="merge-warnings" data-testid="merge-warnings">
        {plan.summary.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
      </ul>}
    </div>}

    <div className="merge-columns">
      <section className="merge-subpanel" data-testid="junction-panel">
        <h3>接点与米数 <small>{junctions.length} 处</small></h3>
        {junctions.length ? <ul className="junction-list" data-testid="junction-list">
          {junctions.map(junction => <li key={junction.id} data-testid="junction-item">
            <div className="junction-main">
              <strong>{junction.label}</strong>
              <code>{junction.trayKey} · {Number(junction.meters).toFixed(2)} m</code>
            </div>
            <div className="junction-teams">
              {junction.teams.map(team => <StatusPill key={team.teamId + (team.sourceCode ?? '')} tone="neutral">{team.teamName}{team.sourceCode ? '·' + team.sourceCode : ''}</StatusPill>)}
            </div>
          </li>)}
        </ul> : <p className="muted">合并后，两组在原槽上标注的接点会列在这里，按米数分别保留。</p>}
      </section>

      <section className="merge-subpanel" data-testid="pending-segments">
        <h3>容量报数待核 <small>{pendingConflicts.length} 个槽段</small></h3>
        {conflicts.length === 0 && <p className="muted">尚未出现同一槽段的不同容量报数。</p>}
        {conflicts.map(conflict => {
          const trayName = items.find(item => item.id === conflict.trayItemId)?.name ?? conflict.segmentKey
          return <div className={'conflict-card' + (conflict.verdict ? ' resolved' : '')} key={conflict.segmentKey}
            data-testid={'conflict-' + conflict.segmentKey}>
          <div className="conflict-title">
            <strong>{trayName}（{conflict.segmentKey}）</strong>
            {conflict.verdict
              ? <StatusPill tone="good" data-testid={'verdict-done-' + conflict.segmentKey}>已核定 {conflict.verdict.value} 根</StatusPill>
              : <StatusPill tone="warn">两份报数不一致 · 待核</StatusPill>}
          </div>
          <ul className="report-list">
            {conflict.reports.map(report => <li key={report.id}>
              <div><strong>{report.teamName}</strong><span className="report-value">{report.value} 根</span></div>
              <small>{report.fileName}{report.reportedAt ? ' · ' + timeShort(report.reportedAt) : ''}</small>
              <Button className="small-button" disabled={!canWrite}
                data-testid={'choose-report-' + conflict.segmentKey + '-' + report.id}
                onClick={() => chooseReport(conflict.segmentKey, report.id)}>采用此报数</Button>
            </li>)}
          </ul>
          {conflict.verdict && <p className="verdict-meta">核定人：{conflict.verdict.byLabel} · {timeShort(conflict.verdict.at)}；原始报数继续留档。</p>}
          {canWrite && <div className="verdict-manual">
            <label className="field"><span>或录入核定容量（根）</span>
              <input type="number" min={1} max={200} step={1} placeholder="例如 3"
                data-testid={'verdict-value-' + conflict.segmentKey}
                value={verdictInputs[conflict.segmentKey] ?? ''}
                onChange={event => setVerdictInputs(previous => ({ ...previous, [conflict.segmentKey]: event.target.value }))} />
            </label>
            <Button onClick={() => verifyManual(conflict.segmentKey)} data-testid={'verify-' + conflict.segmentKey}>核定容量</Button>
          </div>}
        </div>
        })}
      </section>
    </div>

    <section className="merge-subpanel shelved-panel" data-testid="shelved-panel">
      <div className="shelved-head">
        <h3>演算回避与搁置线路 <small>{preview.shelved.length} 条搁置</small></h3>
        <div className="actions">
          <Button onClick={runAvoidance} disabled={role === 'reader'} data-testid="run-avoidance-button">保存避核演算</Button>
          <Button primary onClick={reconnect} disabled={role === 'reader'} data-testid="reconnect-button">核定后接回搁置线路</Button>
          <Link className="app-link" to="/workbench">到路径分配查看</Link>
        </div>
      </div>
      <p className="muted">实时按当前合并结果演算：待核槽段不参与搜索，其余已合并的槽段、接点与线路照常使用。</p>
      {preview.shelved.length > 0
        ? <ul className="shelved-list" data-testid="shelved-lines">
          {preview.shelved.map(line => <li key={line.id} data-testid="shelved-item">
            <div><strong>{line.name}</strong><p>{line.reason}</p></div>
            <StatusPill tone="warn">搁置 · {line.pendingSegmentKeys.join('、')}</StatusPill>
          </li>)}
        </ul>
        : <div className="shelved-clear" data-testid="shelved-clear">
          <StatusPill tone="good">没有被待核槽段搁置的线路</StatusPill>
          <span>容量核定后点击“接回搁置线路”，系统用原有线路记录重新演算，无需再录一遍。</span>
        </div>}
      {reconnectFeedback && <p className="merge-notice" role="status" data-testid="reconnect-feedback">{reconnectFeedback}</p>}
    </section>
  </section>
}
