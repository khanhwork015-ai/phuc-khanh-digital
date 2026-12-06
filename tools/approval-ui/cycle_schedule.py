"""Apply one Brand's durable cycle without converting reservations into fake posts."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
import hashlib
import os
import sqlite3


def read_web_actor(db, customer_id, actor):
    token=os.environ.get('PK_WEB_SESSION_TOKEN','')
    now=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
    user=db.execute('SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>? AND u.is_active=1', (hashlib.sha256(token.encode()).hexdigest(),now)).fetchone() if token else None
    if not user or user['username']!=actor or user['role'] not in ('ADMIN','DIRECTOR','MODERATOR'):
        raise PermissionError('Cần phiên web có quyền quản lý nội dung.')
    if user['role']!='ADMIN' and not db.execute('SELECT 1 FROM user_fanpage_access WHERE user_id=? AND customer_id=?',(user['id'],customer_id)).fetchone():
        raise PermissionError('Tài khoản không được gán Brand này.')


def cycle_date_error(e, target, when):
    """Validate a manual schedule against existing reservations for a Brand."""
    file=os.environ.get('PK_WEB_DB_PATH','')
    if not file:return ''
    with closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=ro',uri=True)) as db:
        db.row_factory=sqlite3.Row
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='publishing_cycles'").fetchone():return ''
        customer=db.execute('SELECT id FROM customers WHERE javis_client_slug=?',(target.parent.parent.name,)).fetchone()
        if not customer:return ''
        if not db.execute('SELECT 1 FROM publishing_cycles WHERE customer_id=? LIMIT 1',(customer['id'],)).fetchone():return ''
        row=db.execute('SELECT s.id,s.scheduled_at,c.starts_on,c.ends_on FROM publishing_slots s JOIN publishing_cycles c ON c.id=s.cycle_id JOIN content_items p ON p.id=s.content_item_id WHERE p.javis_item_id=?',(target.relative_to(e.FANPAGES_DIR).as_posix(),)).fetchone()
        if not row:return 'Bài chưa có chỗ trong kế hoạch. Chỉ xếp lịch cho bài đã duyệt.'
        start=e.parse_dt(row['starts_on']+' 00:00');end=e.parse_dt(row['ends_on']+' 00:00')+timedelta(days=1)
        if not start<=when<end:return 'Lịch phải nằm trong chu kỳ của bài. Chọn chu kỳ kế tiếp nếu cần chuyển kỳ.'
        for other in db.execute('SELECT s.scheduled_at FROM publishing_slots s JOIN publishing_cycles c ON c.id=s.cycle_id WHERE c.customer_id=? AND s.id!=?',(customer['id'],row['id'])):
            dt=datetime.fromisoformat(other['scheduled_at'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=7))).replace(tzinfo=None)
            if abs(when-dt)<e.MIN_POST_GAP:return 'Lịch cách một chỗ đã giữ trong kế hoạch dưới 4 giờ. Hãy chọn lịch khác.'
    return ''


def swap_cycle_post(e, cycle_id, slot_id, content_item_id, version, actor):
    """Replace one unposted slot item with an unassigned draft for the same Brand."""
    file=os.environ.get('PK_WEB_DB_PATH','')
    if not file:return {'ok':False,'error':'Thiếu database web cho kế hoạch chu kỳ.'}
    originals=[];transaction=False
    with e.publishing_lock(), closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=rw',uri=True,timeout=10,isolation_level=None)) as db:
        db.row_factory=sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        try:
            cycle=db.execute('SELECT * FROM publishing_cycles WHERE id=?',(cycle_id,)).fetchone()
            if not cycle:raise ValueError('Không tìm thấy chu kỳ.')
            if int(cycle['version'])!=int(version):raise ValueError('Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.')
            read_web_actor(db,cycle['customer_id'],actor)
            slot=db.execute('SELECT * FROM publishing_slots WHERE id=? AND cycle_id=?',(slot_id,cycle_id)).fetchone()
            if not slot:raise ValueError('Không tìm thấy chỗ trong kế hoạch này.')
            if slot['content_item_id']==content_item_id:raise ValueError('Bài này đã nằm ở chỗ đó.')
            if local_time(slot['scheduled_at'])<=e.publish_now()+timedelta(minutes=2):
                raise ValueError('Chỗ này đã đến giờ hoặc quá hạn. Hãy sắp lại kế hoạch trước khi đổi bài.')
            customer=db.execute('SELECT javis_client_slug FROM customers WHERE id=?',(cycle['customer_id'],)).fetchone()
            slug=customer['javis_client_slug'] if customer else None
            if not slug:raise ValueError('Brand chưa liên kết với nguồn bài Javis.')
            candidate=db.execute('SELECT * FROM content_items WHERE id=? AND customer_id=?',(content_item_id,cycle['customer_id'])).fetchone()
            if not candidate:raise ValueError('Không tìm thấy bài dự bị trong Brand này. Tải lại danh sách bài.')
            if db.execute('SELECT 1 FROM publishing_slots WHERE content_item_id=? LIMIT 1',(content_item_id,)).fetchone():
                raise ValueError('Bài này đã được gắn vào một chỗ khác.')
            if candidate['status'] != 'approved':
                raise ValueError('Chỉ chọn được bài đã duyệt để xếp lịch đăng.')
            candidate_target=e.resolve_post_file(candidate['javis_item_id'])
            if not candidate_target or candidate_target.parent.parent.name!=slug:
                raise ValueError('Không tìm thấy bài dự bị trong nguồn Javis của Brand này.')
            candidate_meta,candidate_body=e.parse_frontmatter(candidate_target.read_text(encoding='utf-8-sig'))
            mapping={'Chờ duyệt':'pending_review','Chờ khách duyệt':'pending_client','Đã duyệt':'approved','Chờ đăng':'scheduled','Đã đăng':'published','Sửa lại':'changes_requested'}
            candidate_state=mapping.get(e.normalize_status(str(candidate_meta.get('status') or '')),candidate['status'])
            if candidate_state!=candidate['status'] or candidate_state != 'approved':
                raise ValueError('Trạng thái bài dự bị vừa thay đổi. Tải lại danh sách bài.')
            if candidate_meta.get('publishing_started_at') or candidate_meta.get('post_id') or candidate_meta.get('published_at'):
                raise ValueError('Bài dự bị đã bắt đầu đăng hoặc đã đăng; không thể chọn.')

            old=None;old_target=None;old_meta=None;old_body='';old_state=None
            if slot['content_item_id']:
                old=db.execute('SELECT * FROM content_items WHERE id=? AND customer_id=?',(slot['content_item_id'],cycle['customer_id'])).fetchone()
                if not old:raise ValueError('Bài đang gắn vào chỗ này không còn trong Brand.')
                old_target=e.resolve_post_file(old['javis_item_id'])
                if not old_target or old_target.parent.parent.name!=slug:
                    raise ValueError('Không tìm thấy bài hiện tại trong nguồn Javis của Brand.')
                old_meta,old_body=e.parse_frontmatter(old_target.read_text(encoding='utf-8-sig'))
                old_state=mapping.get(e.normalize_status(str(old_meta.get('status') or '')),old['status'])
                if old['status']=='published' or old_state=='published':raise ValueError('Bài đã đăng không thể đổi khỏi kế hoạch.')
                if old_state not in ('approved','scheduled'):
                    raise ValueError('Trạng thái bài hiện tại không cho phép đổi khỏi kế hoạch.')
                if old_meta.get('publishing_started_at') or old_meta.get('post_id') or old_meta.get('published_at'):
                    raise ValueError('Bài hiện tại đang đăng hoặc đã đăng; không thể đổi.')
                if (old['status']=='scheduled') != (old_state=='scheduled'):
                    raise ValueError('Trạng thái lịch đăng chưa đồng bộ giữa Javis và kế hoạch. Đồng bộ lại trước khi đổi.')

            db.execute('BEGIN IMMEDIATE');transaction=True
            current=db.execute('SELECT version FROM publishing_cycles WHERE id=?',(cycle_id,)).fetchone()
            fresh_slot=db.execute('SELECT content_item_id,scheduled_at FROM publishing_slots WHERE id=? AND cycle_id=?',(slot_id,cycle_id)).fetchone()
            if not current or int(current['version'])!=int(version) or not fresh_slot or fresh_slot['content_item_id']!=(old['id'] if old else None):
                raise ValueError('Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.')
            candidate_meta=dict(candidate_meta)
            candidate_meta.update(scheduled_at=local_time(slot['scheduled_at']).strftime('%Y-%m-%d %H:%M'),publish_at='')
            old_db_state=None
            if old:
                old_meta=dict(old_meta)
                old_meta.update(scheduled_at='',publish_at='')
                old_db_state=old_state
                if old_state=='scheduled':
                    job_id=str(old_meta.get('publish_job_id') or '')
                    if not job_id or not e.cancel_javis_job(job_id):
                        raise ValueError('Chưa xác nhận huỷ lịch đăng cũ. Không đổi bài; tải lại và đối soát lịch Javis.')
                    old_meta.update(status=e.STATUS_DA_DUYET,publish_job_id='',publish_token='',publish_at='')
                    old_db_state='approved'
                    if e.approval_error(old_meta,old_body,slug):
                        old_meta.update(status=e.STATUS_CHO_DUYET,approval_digest='',admin_approved_at='',admin_approved_by='',customer_approved_at='',customer_approved_by='')
                        old_db_state='pending_review'

            candidate_original=candidate_target.read_bytes()
            originals.append((candidate_target,candidate_original))
            if old_target:
                originals.append((old_target,old_target.read_bytes()))
            e.write_post(candidate_target,candidate_meta,candidate_body)
            if old_target:e.write_post(old_target,old_meta,old_body)
            now=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
            db.execute('UPDATE content_items SET scheduled_at=?,status=?,updated_at=? WHERE id=?',(slot['scheduled_at'],candidate_state,now,candidate['id']))
            if old:db.execute('UPDATE content_items SET scheduled_at=NULL,status=?,updated_at=? WHERE id=?',(old_db_state,now,old['id']))
            changed=db.execute('UPDATE publishing_slots SET content_item_id=? WHERE id=? AND cycle_id=? AND content_item_id IS ?',(candidate['id'],slot_id,cycle_id,old['id'] if old else None))
            if changed.rowcount!=1:raise ValueError('Chỗ trong kế hoạch vừa thay đổi. Tải lại trước khi thử lại.')
            version_update=db.execute('UPDATE publishing_cycles SET version=version+1,updated_at=? WHERE id=? AND version=?',(now,cycle_id,version))
            if version_update.rowcount!=1:raise ValueError('Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.')
            db.execute('COMMIT');transaction=False;originals=[]
            if old:e.audit(actor,'schedule_changed',f"Đổi bài tại chỗ {slot['position']+1}: {old['javis_item_id']} -> {candidate['javis_item_id']}; cycle={cycle_id}")
            else:e.audit(actor,'schedule_changed',f"Gắn bài {candidate['javis_item_id']} vào chỗ {slot['position']+1}; cycle={cycle_id}")
            return {'ok':True,'mirrorUpdated':True,'oldTitle':old['title'] if old else None,'newTitle':candidate['title']}
        except (ValueError,PermissionError,OSError,sqlite3.Error) as exc:
            if transaction:db.execute('ROLLBACK')
            failed=False
            for target,raw in reversed(originals):
                try:
                    temporary=target.with_name(target.name+'.rollback.'+e.secrets.token_hex(6));temporary.write_bytes(raw);os.replace(temporary,target)
                except OSError:failed=True
            suffix=' Có lỗi hoàn tác, cần đối soát dữ liệu.' if failed else ''
            if 'job_id' in locals() and job_id and 'Chưa xác nhận huỷ lịch đăng cũ' not in str(exc):
                suffix+=' Lịch Javis cũ đã huỷ; cần đối soát trước khi thử lại.'
            return {'ok':False,'error':str(exc)+suffix}


def local_time(raw):
    value=str(raw).replace('Z','+00:00')
    parsed=datetime.fromisoformat(value)
    if parsed.tzinfo:return parsed.astimezone(timezone(timedelta(hours=7))).replace(tzinfo=None)
    return parsed


def move_cycle_post(e, content_item_id, scheduled_at, version, actor):
    """Move/swap reservations without touching review evidence or creating publish jobs."""
    file=os.environ.get('PK_WEB_DB_PATH','')
    if not file:return {'ok':False,'error':'Thiếu database web cho kế hoạch chu kỳ.'}
    originals=[];transaction=False
    with e.publishing_lock(), closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=rw',uri=True,timeout=10,isolation_level=None)) as db:
        db.row_factory=sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        try:
            db.execute('BEGIN IMMEDIATE');transaction=True
            source=db.execute('SELECT s.* FROM publishing_slots s JOIN content_items p ON p.id=s.content_item_id WHERE p.id=?',(content_item_id,)).fetchone()
            if not source:raise ValueError('Không tìm thấy bài trong kế hoạch. Tải lại kế hoạch.')
            cycle=db.execute('SELECT * FROM publishing_cycles WHERE id=?',(source['cycle_id'],)).fetchone()
            if not cycle:raise ValueError('Không tìm thấy chu kỳ.')
            read_web_actor(db,cycle['customer_id'],actor)
            if cycle['version']!=version:raise ValueError('Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.')
            when=local_time(scheduled_at)
            if when<=e.publish_now()+timedelta(minutes=2):raise ValueError('Chọn lịch tương lai còn ít nhất 2 phút.')
            if not cycle['starts_on']<=when.date().isoformat()<=cycle['ends_on']:raise ValueError('Lịch phải nằm trong chu kỳ của bài.')
            slots=list(db.execute('SELECT s.* FROM publishing_slots s JOIN publishing_cycles c ON c.id=s.cycle_id WHERE c.customer_id=?',(cycle['customer_id'],)))
            target=next((slot for slot in slots if slot['cycle_id']==cycle['id'] and local_time(slot['scheduled_at'])==when),None)
            time=target['scheduled_at'] if target else scheduled_at
            moves=[(content_item_id,time)]
            if target and target['id']!=source['id'] and target['content_item_id']:
                moves.append((target['content_item_id'],source['scheduled_at']))
            customer=db.execute('SELECT javis_client_slug FROM customers WHERE id=?',(cycle['customer_id'],)).fetchone()
            slug=customer['javis_client_slug'] if customer else None
            if not slug:raise ValueError('Brand chưa liên kết với nguồn bài Javis.')
            mapping={'Chờ duyệt':'pending_review','Chờ khách duyệt':'pending_client','Đã duyệt':'approved','Sửa lại':'changes_requested'}
            changes=[]
            for post_id,new_time in moves:
                post=db.execute('SELECT * FROM content_items WHERE id=? AND customer_id=?',(post_id,cycle['customer_id'])).fetchone()
                if not post or post['status']!='approved' or post['published_at']:
                    raise ValueError('Chỉ đổi lịch bài đã duyệt. Bài chưa duyệt không thể chiếm chỗ trong kế hoạch.')
                path=e.resolve_post_file(post['javis_item_id'])
                if not path or path.parent.parent.name!=slug:raise ValueError('Không tìm thấy nguồn bài trong Brand này.')
                raw=path.read_bytes();meta,body=e.parse_frontmatter(raw.decode('utf-8-sig'))
                if mapping.get(e.normalize_status(str(meta.get('status') or '')))!='approved':
                    raise ValueError('Chỉ đổi lịch bài đã duyệt. Bài chưa duyệt không thể chiếm chỗ trong kế hoạch.')
                if any(meta.get(key) for key in ('publish_job_id','publish_token','publishing_started_at','publish_uncertain','post_id','published_at')):
                    raise ValueError('Bài đang có job đăng hoặc đã bắt đầu đăng; không thể đổi lịch.')
                changes.append((path,raw,dict(meta),body,post_id,new_time))
            ids={post_id for post_id,_ in moves}
            reserved=[local_time(slot['scheduled_at']) for slot in slots if slot['id']!=source['id'] and (not target or slot['id']!=target['id'])]
            for post in db.execute("SELECT id,status,scheduled_at,published_at FROM content_items WHERE customer_id=? AND status IN ('approved','scheduled','published')",(cycle['customer_id'],)):
                if post['id'] in ids:continue
                raw_time=post['published_at'] if post['status']=='published' else post['scheduled_at']
                if raw_time:reserved.append(local_time(raw_time))
                elif post['status'] in ('published','scheduled'):raise ValueError('Có bài đã/chờ đăng thiếu giờ hợp lệ. Cần đối soát.')
            paths=[change[0] for change in changes]
            for path,raw,meta,body,post_id,new_time in changes:
                dt=local_time(new_time)
                if dt<=e.publish_now()+timedelta(minutes=2):raise ValueError('Không thể chuyển bài về chỗ đã quá hạn.')
                history=e.parse_dt(str(meta.get('last_published_at') or ''))
                occupied=reserved+e.schedule_conflicts(path,excluded_targets=paths)+([history] if history else [])
                if any(abs(dt-other)<e.MIN_POST_GAP for other in occupied):raise ValueError('Mỗi Fanpage phải cách nhau ít nhất 4 giờ, tính cả bài đã đăng và chỗ đã giữ.')
                reserved.append(dt)
            if target and target['id']==source['id']:
                db.execute('COMMIT');transaction=False
                return {'ok':True,'mirrorUpdated':True,'scheduledAt':time,'items':[{'id':content_item_id,'scheduledAt':time}]}
            now=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
            for path,raw,meta,body,post_id,new_time in changes:
                originals.append((path,raw))
                meta['scheduled_at']=local_time(new_time).strftime('%Y-%m-%d %H:%M')
                meta['publish_at']=''
                e.write_post(path,meta,body)
                db.execute('UPDATE content_items SET scheduled_at=?,updated_at=? WHERE id=? AND customer_id=?',(new_time,now,post_id,cycle['customer_id']))
            if target:
                db.execute('UPDATE publishing_slots SET content_item_id=NULL WHERE id IN (?,?)',(source['id'],target['id']))
                db.execute('UPDATE publishing_slots SET content_item_id=? WHERE id=?',(content_item_id,target['id']))
                db.execute('UPDATE publishing_slots SET content_item_id=? WHERE id=?',(target['content_item_id'],source['id']))
            else:db.execute('UPDATE publishing_slots SET scheduled_at=? WHERE id=?',(time,source['id']))
            updated=db.execute('UPDATE publishing_cycles SET version=version+1,updated_at=? WHERE id=? AND version=?',(now,cycle['id'],version))
            if updated.rowcount!=1:raise ValueError('Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.')
            db.execute('COMMIT');transaction=False;originals=[]
            e.audit(actor,'schedule_changed',f"Đổi lịch {content_item_id}; cycle={cycle['id']}; swapped={len(moves)==2}")
            return {'ok':True,'mirrorUpdated':True,'scheduledAt':time,'items':[{'id':post_id,'scheduledAt':new_time} for post_id,new_time in moves]}
        except (ValueError,PermissionError,OSError,sqlite3.Error) as exc:
            if transaction:db.execute('ROLLBACK')
            failed=False
            for path,raw in reversed(originals):
                try:
                    temporary=path.with_name(path.name+'.rollback.'+e.secrets.token_hex(6));temporary.write_bytes(raw);os.replace(temporary,path)
                except OSError:failed=True
            return {'ok':False,'error':str(exc)+(' Có lỗi hoàn tác, cần đối soát dữ liệu.' if failed else '')}


def apply_cycle(e, cycle_id, actor):
    file=os.environ.get('PK_WEB_DB_PATH','')
    if not file:return {'ok':False,'error':'Thiếu database web cho kế hoạch chu kỳ.'}
    with e.publishing_lock(), closing(sqlite3.connect(Path(file).resolve().as_uri()+'?mode=rw',uri=True,timeout=5,isolation_level=None)) as db:
        db.row_factory=sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        originals=[];transaction=False
        try:
            cycle=db.execute('SELECT * FROM publishing_cycles WHERE id=?',(cycle_id,)).fetchone()
            if not cycle:raise ValueError('Không tìm thấy chu kỳ.')
            read_web_actor(db,cycle['customer_id'],actor)
            slots=[dict(row) for row in db.execute('SELECT * FROM publishing_slots WHERE cycle_id=? ORDER BY scheduled_at,position',(cycle_id,))]
            rows=[dict(row) for row in db.execute('SELECT p.*,s.id AS slot_id,s.cycle_id AS assigned_cycle,s.scheduled_at AS slot_time FROM content_items p LEFT JOIN publishing_slots s ON s.content_item_id=p.id WHERE p.customer_id=? ORDER BY coalesce(p.scheduled_at,\'9999\'),p.id',(cycle['customer_id'],))]
            now=e.publish_now();lead=now+timedelta(minutes=e.POSTING_WINDOWS['leadMinutes'])
            def local(raw):
                if not raw:return None
                try:return datetime.fromisoformat(str(raw).replace('Z','+00:00')).astimezone(timezone(timedelta(hours=7))).replace(tzinfo=None) if 'T' in str(raw) and ('Z' in str(raw) or '+' in str(raw)[10:]) else e.parse_dt(str(raw))
                except ValueError:return None
            def iso(dt):return dt.replace(tzinfo=timezone(timedelta(hours=7))).astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
            start=e.parse_dt(cycle['starts_on']+' 00:00');end=e.parse_dt(cycle['ends_on']+' 00:00')+timedelta(days=1)
            anchors=[];candidates=[];facts=[];cleanup=[]
            mapping={'Chờ duyệt':'pending_review','Chờ khách duyệt':'pending_client','Đã duyệt':'approved','Chờ đăng':'scheduled','Đã đăng':'published','Sửa lại':'changes_requested'}
            for row in rows:
                target=e.resolve_post_file(row['javis_item_id'])
                meta,body=e.parse_frontmatter(target.read_text(encoding='utf-8-sig')) if target else ({},'')
                state=mapping.get(e.normalize_status(str(meta.get('status') or '')),row['status'])
                actual=local(meta.get('published_at') or row.get('published_at')) if state=='published' else local(meta.get('publish_at') or meta.get('scheduled_at') or row.get('scheduled_at'))
                if meta.get('publishing_started_at') and not meta.get('published_at'):raise ValueError(f"Bài {row['title']} có phiên đăng chưa rõ kết quả. Đối soát trước khi sắp lại.")
                if state in ('published','scheduled') and not actual:raise ValueError('Có bài đã/chờ đăng thiếu giờ hợp lệ. Cần đối soát.')
                locked=state=='published' or (state=='scheduled' and actual>now)
                if locked:
                    anchors.append(actual)
                    if start<=actual<end:
                        slot=next((s for s in slots if s['content_item_id']==row['id']),None)
                        if not slot:
                            empty=[s for s in slots if not s['content_item_id']]
                            if not empty:raise ValueError('Số bài đã/chờ đăng vượt chỉ tiêu. Cần điều chỉnh kế hoạch.')
                            slot=min(empty,key=lambda s:abs(local(s['scheduled_at'])-actual))
                        slot.update(content_item_id=row['id'],scheduled_at=iso(actual))
                        facts.append((row['id'],state,iso(actual)))
                    continue
                if state in ('pending_review','pending_client','changes_requested'):
                    if actual or row['assigned_cycle']:
                        if any(meta.get(key) for key in ('publish_job_id','publish_token','publishing_started_at')):
                            raise ValueError(f"Bài {row['title']} chưa duyệt nhưng còn thông tin job đăng. Đối soát trước khi sắp chu kỳ.")
                        if not target:raise ValueError(f"Không tìm thấy nguồn bài {row['title']} để gỡ lịch trước duyệt.")
                        changed=dict(meta);changed.update(scheduled_at='',publish_at='',schedule_error='')
                        cleanup.append((row,target,changed,body,state,None))
                        own=next((s for s in slots if s['content_item_id']==row['id']),None)
                        if own:own['content_item_id']=None
                    continue
                if row['assigned_cycle'] and row['assigned_cycle']!=cycle_id and local(row['slot_time'])>now:
                    if actual:anchors.append(actual)
                    continue
                own=next((s for s in slots if s['content_item_id']==row['id']),None)
                if own and local(own['scheduled_at'])>now+timedelta(minutes=2) and actual and actual>now+timedelta(minutes=2):
                    if actual and abs(local(own['scheduled_at'])-actual)>timedelta(minutes=1):raise ValueError(f"Lịch {row['title']} lệch kế hoạch. Kiểm tra trước khi sắp lại.")
                    anchors.append(local(own['scheduled_at']));continue
                if state not in ('approved','scheduled'):continue
                if not target:raise ValueError(f"Không tìm thấy nguồn bài {row['title']}.")
                if not e.get_page_info(target.parent.parent).get('connected'):raise ValueError('Brand chưa kết nối Fanpage; có thể lập kế hoạch nhưng chưa gắn lịch đăng.')
                if own:own['content_item_id']=None
                candidates.append((row,target,meta,body,state,actual))
            available=[slot for slot in slots if not slot['content_item_id'] and local(slot['scheduled_at'])>=lead]
            assignments=[];backlog=[];expired=0
            for row,target,meta,body,state,actual in candidates:
                own=next((s for s in slots if s['content_item_id']==row['id']),None)
                slot=next((slot for slot in available if all(abs(local(slot['scheduled_at'])-dt)>=e.MIN_POST_GAP for dt in anchors)),None)
                changed=dict(meta)
                if state!='scheduled':changed['publish_at']=''
                if state=='scheduled':
                    if not meta.get('publish_job_id') or not e.cancel_javis_job(str(meta['publish_job_id'])):
                        raise ValueError(f"Chưa xác nhận huỷ lịch cũ của {row['title']}. Không tự đăng lại; cần đối soát job.")
                    changed.update(status=e.STATUS_DA_DUYET,publish_job_id='',publish_token='',publish_at='');state='approved';expired+=1
                    if e.approval_error(meta,body,target.parent.parent.name):
                        changed.update(status=e.STATUS_CHO_DUYET,approval_digest='',admin_approved_at='',admin_approved_by='',customer_approved_at='',customer_approved_by='',scheduled_at='');state='pending_review'
                        if own:own['content_item_id']=None
                        cleanup.append((row,target,changed,body,state,None))
                        continue
                if slot:
                    when=local(slot['scheduled_at']);changed['scheduled_at']=when.strftime('%Y-%m-%d %H:%M');available.remove(slot);anchors.append(when)
                    slot['content_item_id']=row['id'];assignments.append((row,target,changed,body,state,slot))
                else:
                    changed['scheduled_at']='';backlog.append((row,target,changed,body,state,None))
            db.execute('BEGIN IMMEDIATE');transaction=True
            current=db.execute('SELECT version FROM publishing_cycles WHERE id=?',(cycle_id,)).fetchone()
            if not current or current['version']!=cycle['version']:raise ValueError('Kế hoạch vừa thay đổi. Tải lại để sắp đúng chu kỳ.')
            changed_items=assignments+backlog+cleanup
            for row,target,meta,body,state,slot in changed_items:
                originals.append((target,target.read_bytes()));e.write_post(target,meta,body)
                db.execute('UPDATE publishing_slots SET content_item_id=NULL WHERE content_item_id=?',(row['id'],))
                db.execute('UPDATE content_items SET scheduled_at=?,status=?,updated_at=? WHERE id=?',(slot['scheduled_at'] if slot else None,state,iso(now),row['id']))
            db.execute('UPDATE publishing_slots SET content_item_id=NULL WHERE cycle_id=?',(cycle_id,))
            for slot in slots:db.execute('UPDATE publishing_slots SET scheduled_at=?,content_item_id=? WHERE id=? AND cycle_id=?',(slot['scheduled_at'],slot['content_item_id'],slot['id'],cycle_id))
            for pid,state,time in facts:db.execute('UPDATE content_items SET status=?,scheduled_at=?,published_at=CASE WHEN ?=\'published\' THEN ? ELSE published_at END WHERE id=?',(state,time,state,time,pid))
            db.execute('COMMIT');transaction=False;originals=[]
            for row,_,_,_,_,slot in changed_items:e.audit(actor,'schedule_changed',f"{row['javis_item_id']} -> {slot['scheduled_at'] if slot else 'Dự phòng: chu kỳ thiếu chỗ'}; cycle={cycle_id}")
            return {'ok':True,'mirrorUpdated':True,'assigned':sum(bool(slot['content_item_id']) for slot in slots),'changed':len(assignments),'unassigned':len(backlog),'expiredQueued':expired,
                    'items':[{'file':row['javis_item_id'],'scheduledAt':slot['scheduled_at']} for row,_,_,_,_,slot in assignments]}
        except (ValueError,PermissionError,OSError,sqlite3.Error) as exc:
            if transaction:db.execute('ROLLBACK')
            failed=False
            for target,raw in reversed(originals):
                try:
                    temporary=target.with_name(target.name+'.rollback.'+e.secrets.token_hex(6));temporary.write_bytes(raw);os.replace(temporary,target)
                except OSError:failed=True
            return {'ok':False,'error':str(exc)+(' Có lỗi hoàn tác, cần đối soát dữ liệu.' if failed else '')}
