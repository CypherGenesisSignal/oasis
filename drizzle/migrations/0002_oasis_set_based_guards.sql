-- Same rules as before, rewritten so each step reads the pool once instead of
-- once per record, plus a size limit on the stored pool.
CREATE OR REPLACE FUNCTION public.oasis_snapshot(_permission text DEFAULT 'read') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.oasis_pools; c text := coalesce(auth.jwt()->>'client_id',''); g public.oasis_client_grants; visible jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
 IF c='' THEN
  INSERT INTO public.oasis_pools(owner_id) VALUES(auth.uid()) ON CONFLICT(owner_id) DO NOTHING;
 END IF;
 SELECT * INTO p FROM public.oasis_pools WHERE owner_id=auth.uid();
 IF p.id IS NULL THEN RAISE EXCEPTION 'POOL_NOT_FOUND'; END IF;
 IF c<>'' THEN
  SELECT * INTO g FROM public.oasis_client_grants WHERE pool_id=p.id AND client_id=c AND NOT revoked;
  IF g.client_id IS NULL OR NOT (_permission=ANY(g.permissions)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF 'read'=ANY(g.permissions) THEN
   -- A lineage is visible only when every retained record in it is externally-shareable.
   WITH recs AS MATERIALIZED (SELECT t.val, t.ord FROM jsonb_array_elements(p.records) WITH ORDINALITY AS t(val, ord)),
   hidden AS (SELECT DISTINCT recs.val->>'lineageId' AS lid FROM recs WHERE recs.val->>'visibility' IS DISTINCT FROM 'externally-shareable')
   SELECT coalesce(jsonb_agg(recs.val ORDER BY recs.ord),'[]'::jsonb) INTO visible FROM recs WHERE NOT EXISTS (SELECT 1 FROM hidden h WHERE h.lid = recs.val->>'lineageId');
  ELSE visible := '[]'::jsonb; END IF;
 ELSE visible:=p.records; END IF;
 RETURN jsonb_build_object('id',p.id,'version',p.version,'records',visible,'permissions',CASE WHEN c='' THEN to_jsonb(ARRAY['read','propose','approve','revise','revoke']) ELSE to_jsonb(g.permissions) END);
END $$;

CREATE OR REPLACE FUNCTION public.oasis_commit(_version bigint, _records jsonb, _operation text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.oasis_pools; c text:=coalesce(auth.jwt()->>'client_id',''); g public.oasis_client_grants; r jsonb; old jsonb; base jsonb; combined jsonb; needed text; e jsonb;
 by_id jsonb; lineages jsonb; hidden jsonb; added jsonb[] := ARRAY[]::jsonb[]; rep_ids text[] := ARRAY[]::text[]; rep_vals jsonb[] := ARRAY[]::jsonb[];
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
 SELECT * INTO p FROM public.oasis_pools WHERE owner_id=auth.uid() FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'POOL_NOT_FOUND'; END IF;
 IF p.version<>_version THEN RAISE EXCEPTION 'CONCURRENT_MODIFICATION'; END IF;
 IF jsonb_typeof(_records)<>'array' OR jsonb_array_length(_records)>10000 THEN RAISE EXCEPTION 'INVALID_RECORDS'; END IF;
 IF pg_column_size(_records) > 8388608 THEN RAISE EXCEPTION 'POOL_TOO_LARGE'; END IF;
 combined := _records;
 IF c<>'' THEN
  needed:=CASE WHEN _operation IN ('propose','revise') THEN _operation WHEN _operation='forget' THEN 'revoke' ELSE 'denied' END;
  SELECT * INTO g FROM public.oasis_client_grants WHERE pool_id=p.id AND client_id=c AND NOT revoked;
  IF g.client_id IS NULL OR NOT (needed=ANY(g.permissions)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  -- One pass builds the lookups the per-record checks need: record by id, lineages
  -- that exist, and lineages holding anything that is not externally-shareable.
  SELECT coalesce(jsonb_object_agg(x.val->>'id', x.val),'{}'::jsonb),
         coalesce(jsonb_object_agg(x.val->>'lineageId', true),'{}'::jsonb),
         coalesce(jsonb_object_agg(x.val->>'lineageId', true) FILTER (WHERE x.val->>'visibility' IS DISTINCT FROM 'externally-shareable'),'{}'::jsonb)
    INTO by_id, lineages, hidden FROM jsonb_array_elements(p.records) AS x(val);
  FOR r IN SELECT n.val FROM jsonb_array_elements(_records) AS n(val) LOOP
   old := by_id -> (r->>'id');
   IF old=r THEN CONTINUE; END IF;
   IF _operation IN ('propose','revise') THEN
    IF old IS NOT NULL OR r->>'status'<>'pending' OR r ? 'revision' OR r ? 'supersedesId' OR r ? 'supersededById' OR r->>'visibility'<>'externally-shareable' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF r->>'id' !~ '^mem_[A-Za-z0-9_-]+$' OR r->>'lineageId' !~ '^lin_[A-Za-z0-9_-]+$' OR length(r->>'title') NOT BETWEEN 1 AND 200 OR length(r->>'content') NOT BETWEEN 1 AND 20000 OR r->>'type' NOT IN ('fact','preference','decision','summary','entity','relationship','note','reference') OR jsonb_typeof(r->'tags')<>'array' OR (r->>'sourceConfidence')::numeric NOT BETWEEN 0 AND 1 THEN RAISE EXCEPTION 'INVALID_RECORD'; END IF;
    IF r ? 'proposedAgainstId' THEN
     base := by_id -> (r->>'proposedAgainstId');
     IF base IS NULL OR base->>'lineageId' IS DISTINCT FROM r->>'lineageId' OR base->>'status' IS DISTINCT FROM 'active' OR base->>'visibility' IS DISTINCT FROM 'externally-shareable' THEN RAISE EXCEPTION 'CANDIDATE_BASE_STALE'; END IF;
     IF hidden ? (r->>'lineageId') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
     e := base->'provenance'->'originating';
    ELSE
     IF lineages ? (r->>'lineageId') THEN RAISE EXCEPTION 'LINEAGE_COLLISION'; END IF;
     e:=NULL;
    END IF;
    r:=jsonb_set(r,'{createdAt}',to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    r:=jsonb_set(r,'{updatedAt}',r->'createdAt');
    old:=jsonb_build_object('origin',jsonb_build_object('kind','model','modelId','oauth:'||c,'runtime','unknown'),'action','captured','recordedAt',r->'createdAt','sourceRef','oauth:'||c);
    r:=jsonb_set(r,'{provenance}',jsonb_build_object('originating',coalesce(e,old),'events',jsonb_build_array(old)));
    added:=array_append(added,r);
   ELSIF _operation='forget' THEN
    IF old IS NULL OR old->>'status'<>'active' OR old->>'visibility'<>'externally-shareable' OR hidden ? (old->>'lineageId') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    r:=jsonb_set(old,'{status}','"forgotten"'::jsonb);
    r:=jsonb_set(r,'{updatedAt}',to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    r:=jsonb_set(r,'{forgottenAt}',r->'updatedAt');
    r:=jsonb_set(r,'{provenance,events}',(old->'provenance'->'events')||jsonb_build_array(jsonb_build_object('origin',jsonb_build_object('kind','model','modelId','oauth:'||c,'runtime','unknown'),'action','forgotten','recordedAt',r->'updatedAt','sourceRef','oauth:'||c)));
    rep_ids:=array_append(rep_ids,r->>'id'); rep_vals:=array_append(rep_vals,r);
   END IF;
  END LOOP;
  -- The stored pool plus the client's accepted changes, assembled once.
  combined:=p.records;
  IF array_length(rep_ids,1) IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(coalesce(rep.v,t.val) ORDER BY t.ord),'[]'::jsonb) INTO combined
     FROM jsonb_array_elements(p.records) WITH ORDINALITY AS t(val,ord)
     LEFT JOIN (SELECT DISTINCT ON (u.rid) u.rid, u.v FROM unnest(rep_ids,rep_vals) WITH ORDINALITY AS u(rid,v,o) ORDER BY u.rid, u.o DESC) rep ON rep.rid=t.val->>'id';
  END IF;
  IF array_length(added,1) IS NOT NULL THEN combined:=combined||to_jsonb(added); END IF;
 ELSE
  -- Owner writes: history that already exists may only be appended to.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_records) AS n(val) JOIN jsonb_array_elements(p.records) AS o(val) ON o.val->>'id'=n.val->>'id'
             WHERE o.val IS DISTINCT FROM n.val AND o.val->'provenance'->'originating' IS DISTINCT FROM n.val->'provenance'->'originating') THEN RAISE EXCEPTION 'IMMUTABLE_ORIGIN'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_records) AS n(val) JOIN jsonb_array_elements(p.records) AS o(val) ON o.val->>'id'=n.val->>'id'
             WHERE o.val IS DISTINCT FROM n.val AND (
               jsonb_array_length(n.val->'provenance'->'events') < jsonb_array_length(o.val->'provenance'->'events')
               OR EXISTS (SELECT 1 FROM jsonb_array_elements(o.val->'provenance'->'events') WITH ORDINALITY AS oe(v,i) WHERE n.val->'provenance'->'events'->(oe.i::int-1) IS DISTINCT FROM oe.v))) THEN RAISE EXCEPTION 'PROVENANCE_NOT_APPEND_ONLY'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(combined) x GROUP BY x->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'DUPLICATE_ID'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(combined) x WHERE x->>'status'='active' GROUP BY x->>'lineageId' HAVING count(*)>1) THEN RAISE EXCEPTION 'LINEAGE_ALREADY_ACTIVE'; END IF;
 UPDATE public.oasis_pools SET records=combined,version=version+1,updated_at=now() WHERE id=p.id;
 RETURN public.oasis_snapshot(CASE WHEN c='' THEN 'read' ELSE needed END);
END $$;

CREATE OR REPLACE FUNCTION public.oasis_validate_pool() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF jsonb_typeof(NEW.records) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.records)>10000 THEN RAISE EXCEPTION 'INVALID_RECORDS'; END IF;
 -- 8 MB of stored memory per pool; the record count alone does not bound size.
 IF pg_column_size(NEW.records) > 8388608 THEN RAISE EXCEPTION 'POOL_TOO_LARGE'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.records) AS x(val) WHERE public.oasis_valid_record(x.val) IS DISTINCT FROM true) THEN RAISE EXCEPTION 'INVALID_RECORD'; END IF;
 IF EXISTS (
   WITH recs AS MATERIALIZED (SELECT x.val FROM jsonb_array_elements(NEW.records) AS x(val)),
   refs AS (SELECT a.val->>'lineageId' AS lid, a.val->>k.name AS ref FROM recs a CROSS JOIN (VALUES ('supersedesId'),('supersededById'),('proposedAgainstId')) AS k(name) WHERE a.val ? k.name)
   SELECT 1 FROM refs WHERE NOT EXISTS (SELECT 1 FROM recs b WHERE b.val->>'id' = refs.ref AND b.val->>'lineageId' = refs.lid)
 ) THEN RAISE EXCEPTION 'INVALID_LINEAGE_REFERENCE'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.records) x WHERE x ? 'revision' GROUP BY x->>'lineageId',x->>'revision' HAVING count(*)>1) THEN RAISE EXCEPTION 'DUPLICATE_REVISION'; END IF;
 RETURN NEW;
END $$;