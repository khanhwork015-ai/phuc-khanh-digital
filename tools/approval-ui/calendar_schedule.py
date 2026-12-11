"""Per-post schedules; old cycle quotas inform cadence without reserving empty dates."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
import calendar
import os
import sqlite3


def cadence_for(e, page):
    file = os.environ.get('PK_WEB_DB_PATH', '')
    if file:
        with closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=ro', uri=True)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='publishing_cycles'").fetchone():
                db.row_factory = sqlite3.Row
                rows = [dict(row) for row in db.execute('SELECT p.* FROM publishing_cycles p JOIN customers c ON c.id=p.customer_id WHERE c.javis_client_slug=? ORDER BY p.starts_on', (page.name,))]
                today = e.publish_now().date()
                row = next((row for row in rows if row['ends_on'] >= str(today)), None)
                if row is None and rows and rows[-1].get('repeat_origin'):
                    row = rows[-1]
                    origin = datetime.fromisoformat(row['repeat_origin'])
                    offset = (today.year-origin.year)*12+today.month-origin.month
                    def boundary(n):
                        total = origin.year*12+origin.month-1+n
                        year, month = divmod(total, 12)
                        return datetime(year,month+1,min(origin.day,calendar.monthrange(year,month+1)[1]))
                    if boundary(offset).date() > today: offset -= 1
                    start, end = boundary(offset), boundary(offset+1)
                elif row:
                    start = e.parse_dt(row['starts_on']+' 00:00')
                    end = e.parse_dt(row['ends_on']+' 00:00')+timedelta(days=1)
                if row and row['target_count'] > 0:
                    return max(e.MIN_POST_GAP, (end-start)/row['target_count']), start
    return timedelta(days=1), e.publish_now()


def prepared_meta(e, target, meta, body):
    changed = dict(meta)
    if e.normalize_status(str(meta.get('status') or '')) == e.STATUS_CHO_DANG:
        changed.update(status=e.STATUS_DA_DUYET, publish_job_id='', publish_token='', publish_at='', schedule_error='')
        if e.approval_error(meta, body, target.parent.parent.name):
            changed.update(status=e.STATUS_CHO_DUYET, approval_digest='', admin_approved_at='', admin_approved_by='', customer_approved_at='', customer_approved_by='')
    changed.update(publish_at='', publish_force_now='')
    return changed


def write_atomic(e, target, raw):
    temporary = target.with_name(target.name+'.reconcile.'+e.secrets.token_hex(6))
    try:
        temporary.write_bytes(raw); os.replace(temporary,target)
    finally:
        temporary.unlink(missing_ok=True)


def mirror_cancellations(e, cancelled):
    """A confirmed remote cancellation is permanent, including on later batch failure."""
    file = os.environ.get('PK_WEB_DB_PATH', '')
    if not file or not cancelled: return
    mapping = {e.STATUS_DA_DUYET:'approved',e.STATUS_CHO_DUYET:'pending_review'}
    with closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=rw',uri=True,timeout=5)) as db, db:
        for rel,meta,_ in cancelled.values():
            when = e.parse_dt(str(meta.get('scheduled_at') or ''))
            iso = when.replace(tzinfo=timezone(timedelta(hours=7))).astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z') if when else None
            now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
            count = db.execute('UPDATE content_items SET status=?,scheduled_at=?,updated_at=? WHERE javis_item_id=?', (mapping[meta['status']],iso,now,rel)).rowcount
            if count != 1: raise ValueError('Chưa khớp bài đã huỷ job với bản sao web. Cần đồng bộ lại.')


def audit_safely(e, actor, action, detail):
    try: e.audit(actor,action,detail)
    except Exception: return False
    return True


def set_schedules(e, files, actor, manual=None):
    with e.publishing_lock():
        selected = {}; written = []; cancelled = {}
        try:
            pages = set()
            for rel in files:
                target = e.resolve_post_file(rel)
                if target is None: raise ValueError('Không tìm thấy bài viết.')
                pages.add(target.parent.parent)
                if target in selected: raise ValueError('Danh sách bài bị trùng.')
                meta, body = e.parse_frontmatter(target.read_text(encoding='utf-8-sig'))
                status = e.normalize_status(str(meta.get('status') or ''))
                if status not in (e.STATUS_CHO_DUYET, e.STATUS_CHO_KHACH, e.STATUS_DA_DUYET, e.STATUS_SUA_LAI, e.STATUS_CHO_DANG):
                    raise ValueError('Bài đã đăng không thể đổi lịch.')
                if any(meta.get(key) for key in ('publishing_started_at','publish_uncertain','publish_cancel_pending','post_id','published_at')):
                    raise ValueError('Bài đang đăng, chưa rõ kết quả hoặc đã đăng. Cần đối soát trước khi đổi lịch.')
                if status != e.STATUS_CHO_DANG and any(meta.get(key) for key in ('publish_job_id','publish_token')):
                    raise ValueError('Trạng thái bài không khớp job đăng hiện tại. Cần đối soát trước khi đổi lịch.')
                actual = e.parse_dt(str(meta.get('publish_at') or meta.get('scheduled_at') or ''))
                if manual is None and actual and actual > e.publish_now()+timedelta(minutes=2): continue
                page = e.get_page_info(target.parent.parent)
                if not page.get('connected'): raise ValueError('Brand chưa kết nối Fanpage.')
                selected[target] = (rel, meta, body, page)
            if len(pages) != 1: raise ValueError('Chỉ sắp lịch cho một Brand mỗi lần.')
            if not selected: return {'ok':True, 'items':[], 'mirrorUpdated':True}
            occupied = []
            for target, (_, meta, _, _) in selected.items():
                occupied.extend(e.schedule_conflicts(target, excluded_targets=selected))
                previous = e.parse_dt(str(meta.get('last_published_at') or ''))
                if previous: occupied.append(previous)
            cadence, start = cadence_for(e, next(iter(selected)).parent.parent)
            earliest = max(e.publish_now()+timedelta(minutes=e.POSTING_WINDOWS['leadMinutes']), start)
            planned = []
            for target, (rel, meta, body, page) in selected.items():
                if manual is not None:
                    candidate = e.validate_review_schedule(target, {**meta, 'scheduled_at':manual})
                else:
                    candidate = e.pick_auto_slot(page, occupied, not_before=earliest)
                    # Prefer one post per date for ordinary quotas, including fixed future posts.
                    while cadence >= timedelta(days=1) and any(candidate.date()==time.date() for time in occupied):
                        candidate = e.pick_auto_slot(page, occupied, not_before=datetime.combine(candidate.date()+timedelta(days=1), datetime.min.time()))
                    earliest = candidate+cadence
                occupied.append(candidate)
                planned.append((target,rel,meta,body,candidate))
            # Validate the whole batch before cancelling any scheduler job.
            changes = []
            for target,rel,meta,body,when in planned:
                changed = prepared_meta(e,target,meta,body)
                if e.normalize_status(str(meta.get('status') or '')) == e.STATUS_CHO_DANG:
                    changed = e.cancel_publish_job(target,meta,body)
                    safe_raw = (e.dump_frontmatter(changed)+'\n\n'+body.strip()+'\n').encode('utf-8')
                    cancelled[target] = (rel,dict(changed),safe_raw)
                    audit_safely(e,actor,'schedule_cancelled',f'{rel}: đã huỷ job cũ; cần lưu/hẹn lịch mới')
                changes.append((target,rel,changed,body,when))
            mapping = {e.STATUS_CHO_DUYET:'pending_review',e.STATUS_CHO_KHACH:'pending_client',e.STATUS_DA_DUYET:'approved',e.STATUS_SUA_LAI:'changes_requested'}
            items=[]
            for target,rel,meta,body,when in changes:
                written.append((target,target.read_bytes()))
                meta['scheduled_at']=when.strftime('%Y-%m-%d %H:%M');e.write_post(target,meta,body)
                items.append({'file':rel,'scheduledAt':when.strftime('%Y-%m-%dT%H:%M:00')+'+07:00','status':mapping[e.normalize_status(str(meta.get('status') or ''))]})
            mirrored=e.mirror_web_schedules(items)
            # The mirror committed: later audit or publish-job failures must not undo only the source.
            written.clear(); cancelled.clear()
            audit_ok = all([audit_safely(e,actor,'schedule_changed',f"{item['file']} -> {item['scheduledAt']}; tối thiểu 4 giờ, giữ dấu duyệt") for item in items])
            scheduled_items = []; schedule_failures = []
            for target,rel,meta,body,when in changes:
                if e.normalize_status(str(meta.get('status') or '')) == e.STATUS_DA_DUYET and not e.approval_error(meta,body,target.parent.parent.name):
                    sched = e.schedule_publish(target,actor)
                    if sched.get('ok'):
                        scheduled_items.append({'file':rel,'scheduledAt':when.strftime('%Y-%m-%dT%H:%M:00')+'+07:00','status':'scheduled'})
                    else:
                        schedule_failures.append(f"{target.stem}: {sched.get('error') or 'chưa hẹn được job đăng'}")
            if scheduled_items:
                try:
                    e.mirror_web_schedules(scheduled_items)
                except (ValueError,OSError,sqlite3.Error):
                    schedule_failures.append('Đã hẹn job đăng nhưng chưa đồng bộ hết trạng thái Chờ đăng về web.')
            warnings = []
            if not audit_ok: warnings.append('Đã lưu lịch nguồn và web; chưa ghi được đầy đủ nhật ký thao tác.')
            if schedule_failures: warnings.append('Đã lưu lịch nhưng chưa hẹn được job đăng tự động: ' + '; '.join(schedule_failures))
            result={'ok':True,'items':[{'file':item['file'],'scheduledAt':item['scheduledAt']} for item in items],'mirrorUpdated':mirrored}
            if warnings: result['warning']=' '.join(warnings)
            if manual is not None:result['scheduledAt']=items[0]['scheduledAt']
            return result
        except (ValueError,OSError,sqlite3.Error) as exc:
            failed=False
            for target,original in reversed(written):
                try:
                    write_atomic(e,target,original)
                except OSError:failed=True
            for target,(_,_,safe_raw) in cancelled.items():
                try: write_atomic(e,target,safe_raw)
                except OSError:failed=True
            try: mirror_cancellations(e,cancelled)
            except (ValueError,OSError,sqlite3.Error):failed=True
            partial = f' Đã huỷ {len(cancelled)} job cũ; các bài này giữ lịch cũ và cần xếp/hẹn lịch lại.' if cancelled else ''
            if cancelled: audit_safely(e,actor,'schedule_reconcile',str(exc)+partial)
            return {'ok':False,'error':str(exc)+partial+(' Có lỗi đối soát dữ liệu, kiểm tra nguồn và web trước khi duyệt.' if failed else '')}
