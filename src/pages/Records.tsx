import { useMemo, useState } from 'react'
import { meta } from '../core/workspace'
import { groupNames, matchingRecords } from '../core/records'
import { emptyRecord } from '../core/validation'
import type { Field, InputValue, Item } from '../core/types'
import { fields } from '../domain/records'
import { Button } from '../library'
import { useWorkspace, workspace } from '../store'
import SectionHead from '../components/SectionHead'
import RecordTable from '../components/RecordTable'
import RecordEditor from '../components/RecordEditor'
import MergePanel from '../components/MergePanel'

export default function Records() {
  const { items, role, junctions } = useWorkspace()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [edited, setEdited] = useState<Item>()
  const editable = role === 'operator'
  const visible = matchingRecords(items, query, group)

  const nodeLabels = useMemo(() => {
    const map = new Map<string, string>()
    for (const junction of junctions) map.set(junction.id, junction.label)
    return map
  }, [junctions])

  function formatCell(field: Field, value: InputValue | undefined) {
    if ((field.key === 'from' || field.key === 'to') && typeof value === 'string') {
      return nodeLabels.get(value) ?? value
    }
    return value === undefined ? '' : String(value)
  }

  return <main>
    <SectionHead title={meta.modules[1]} hint="筛选本批资料。两组离线测绘文件在本页合并，演算可直接引用这里的记录。">
      {editable && <Button primary onClick={() => setEdited(emptyRecord(fields))}>新增记录</Button>}
    </SectionHead>
    <MergePanel />
    <section className="panel records-table-panel">
      <div className="filters">
        <label className="field"><span>搜索记录</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="名称、分组、备注或字段值" /></label>
        <label className="field"><span>分组</span><select value={group} onChange={event => setGroup(event.target.value)}><option value="">全部分组</option>
          {groupNames(items).map(name => <option key={name}>{name}</option>)}</select></label>
        <small>{visible.length} / {items.length} 条</small>
      </div>
      <RecordTable items={visible} fields={fields} editable={editable} onEdit={setEdited} formatCell={formatCell} />
    </section>
    {edited && editable && <RecordEditor source={edited} onSave={workspace.save} onRemove={workspace.remove} onClose={() => setEdited(undefined)} />}
  </main>
}
