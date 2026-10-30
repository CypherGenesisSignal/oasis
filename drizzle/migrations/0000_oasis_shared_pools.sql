CREATE TABLE public.oasis_pools (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL UNIQUE, version bigint NOT NULL DEFAULT 0, records jsonb NOT NULL DEFAULT '[]'::jsonb, updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.oasis_pools TO authenticated;
GRANT ALL ON public.oasis_pools TO service_role;
ALTER TABLE public.oasis_pools ENABLE ROW LEVEL SECURITY;
CREATE POLICY oasis_owner_read ON public.oasis_pools FOR SELECT TO authenticated USING (owner_id = auth.uid() AND coalesce(auth.jwt()->>'client_id','') = '');
CREATE TABLE public.oasis_client_grants (pool_id uuid NOT NULL REFERENCES public.oasis_pools(id) ON DELETE CASCADE, client_id text NOT NULL, label text NOT NULL, permissions text[] NOT NULL DEFAULT ARRAY['read','propose']::text[], revoked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(pool_id,client_id), CONSTRAINT oasis_grant_permissions CHECK (permissions <@ ARRAY['read','propose','revise','revoke']::text[]));
GRANT SELECT, INSERT, UPDATE ON public.oasis_client_grants TO authenticated;
GRANT ALL ON public.oasis_client_grants TO service_role;
ALTER TABLE public.oasis_client_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY oasis_grants_owner ON public.oasis_client_grants FOR ALL TO authenticated USING (coalesce(auth.jwt()->>'client_id','') = '' AND EXISTS (SELECT 1 FROM public.oasis_pools p WHERE p.id=pool_id AND p.owner_id=auth.uid())) WITH CHECK (coalesce(auth.jwt()->>'client_id','') = '' AND EXISTS (SELECT 1 FROM public.oasis_pools p WHERE p.id=pool_id AND p.owner_id=auth.uid()));
CREATE POLICY oasis_grant_self_read ON public.oasis_client_grants FOR SELECT TO authenticated USING (client_id = auth.jwt()->>'client_id' AND EXISTS (SELECT 1 FROM public.oasis_pools p WHERE p.id=pool_id AND p.owner_id=auth.uid()));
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
   SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO visible FROM jsonb_array_elements(p.records) r WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.records) sibling WHERE sibling->>'lineageId'=r->>'lineageId' AND sibling->>'visibility'<>'externally-shareable');
  ELSE visible := '[]'::jsonb; END IF;
 ELSE visible:=p.records; END IF;
 RETURN jsonb_build_object('id',p.id,'version',p.version,'records',visible,'permissions',CASE WHEN c='' THEN to_jsonb(ARRAY['read','propose','approve','revise','revoke']) ELSE to_jsonb(g.permissions) END);
END $$;
REVOKE ALL ON FUNCTION public.oasis_snapshot(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oasis_snapshot(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.oasis_commit(_version bigint, _records jsonb, _operation text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.oasis_pools; c text:=coalesce(auth.jwt()->>'client_id',''); g public.oasis_client_grants; r jsonb; old jsonb; combined jsonb; needed text; e jsonb; idx integer;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
 SELECT * INTO p FROM public.oasis_pools WHERE owner_id=auth.uid() FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'POOL_NOT_FOUND'; END IF;
 IF p.version<>_version THEN RAISE EXCEPTION 'CONCURRENT_MODIFICATION'; END IF;
 IF jsonb_typeof(_records)<>'array' OR jsonb_array_length(_records)>10000 THEN RAISE EXCEPTION 'INVALID_RECORDS'; END IF;
 combined := _records;
 IF c<>'' THEN
  needed:=CASE WHEN _operation IN ('propose','revise') THEN _operation WHEN _operation='forget' THEN 'revoke' ELSE 'denied' END;
  SELECT * INTO g FROM public.oasis_client_grants WHERE pool_id=p.id AND client_id=c AND NOT revoked;
  IF g.client_id IS NULL OR NOT (needed=ANY(g.permissions)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  combined:=p.records;
  FOR r IN SELECT value FROM jsonb_array_elements(_records) LOOP
   SELECT value INTO old FROM jsonb_array_elements(p.records) WHERE value->>'id'=r->>'id';
   IF old=r THEN CONTINUE; END IF;
   IF _operation IN ('propose','revise') THEN
    IF old IS NOT NULL OR r->>'status'<>'pending' OR r ? 'revision' OR r ? 'supersedesId' OR r ? 'supersededById' OR r->>'visibility'<>'externally-shareable' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF r->>'id' !~ '^mem_[A-Za-z0-9_-]+$' OR r->>'lineageId' !~ '^lin_[A-Za-z0-9_-]+$' OR length(r->>'title') NOT BETWEEN 1 AND 200 OR length(r->>'content') NOT BETWEEN 1 AND 20000 OR r->>'type' NOT IN ('fact','preference','decision','summary','entity','relationship','note','reference') OR jsonb_typeof(r->'tags')<>'array' OR (r->>'sourceConfidence')::numeric NOT BETWEEN 0 AND 1 THEN RAISE EXCEPTION 'INVALID_RECORD'; END IF;
    IF r ? 'proposedAgainstId' THEN
     IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p.records) b WHERE b->>'id'=r->>'proposedAgainstId' AND b->>'lineageId'=r->>'lineageId' AND b->>'status'='active' AND b->>'visibility'='externally-shareable') THEN RAISE EXCEPTION 'CANDIDATE_BASE_STALE'; END IF;
     IF EXISTS(SELECT 1 FROM jsonb_array_elements(p.records) b WHERE b->>'lineageId'=r->>'lineageId' AND b->>'visibility'<>'externally-shareable') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
     SELECT value->'provenance'->'originating' INTO e FROM jsonb_array_elements(p.records) WHERE value->>'id'=r->>'proposedAgainstId';
    ELSE
     IF EXISTS(SELECT 1 FROM jsonb_array_elements(p.records) b WHERE b->>'lineageId'=r->>'lineageId') THEN RAISE EXCEPTION 'LINEAGE_COLLISION'; END IF;
     e:=NULL;
    END IF;
    r:=jsonb_set(r,'{createdAt}',to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    r:=jsonb_set(r,'{updatedAt}',r->'createdAt');
    old:=jsonb_build_object('origin',jsonb_build_object('kind','model','modelId','oauth:'||c,'runtime','unknown'),'action','captured','recordedAt',r->'createdAt','sourceRef','oauth:'||c);
    r:=jsonb_set(r,'{provenance}',jsonb_build_object('originating',coalesce(e,old),'events',jsonb_build_array(old)));
    combined:=combined||jsonb_build_array(r);
   ELSIF _operation='forget' THEN
    IF old IS NULL OR old->>'status'<>'active' OR old->>'visibility'<>'externally-shareable' OR EXISTS(SELECT 1 FROM jsonb_array_elements(p.records) b WHERE b->>'lineageId'=old->>'lineageId' AND b->>'visibility'<>'externally-shareable') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    r:=jsonb_set(old,'{status}','"forgotten"'::jsonb);
    r:=jsonb_set(r,'{updatedAt}',to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    r:=jsonb_set(r,'{forgottenAt}',r->'updatedAt');
    r:=jsonb_set(r,'{provenance,events}',(old->'provenance'->'events')||jsonb_build_array(jsonb_build_object('origin',jsonb_build_object('kind','model','modelId','oauth:'||c,'runtime','unknown'),'action','forgotten','recordedAt',r->'updatedAt','sourceRef','oauth:'||c)));
    SELECT jsonb_agg(CASE WHEN x->>'id'=r->>'id' THEN r ELSE x END) INTO combined FROM jsonb_array_elements(combined) x;
   END IF;
  END LOOP;
 ELSE
  FOR r IN SELECT value FROM jsonb_array_elements(_records) LOOP
   SELECT value INTO old FROM jsonb_array_elements(p.records) WHERE value->>'id'=r->>'id';
   IF old IS NOT NULL THEN
    IF old->'provenance'->'originating' IS DISTINCT FROM r->'provenance'->'originating' THEN RAISE EXCEPTION 'IMMUTABLE_ORIGIN'; END IF;
    IF jsonb_array_length(r->'provenance'->'events') < jsonb_array_length(old->'provenance'->'events') THEN RAISE EXCEPTION 'PROVENANCE_NOT_APPEND_ONLY'; END IF;
    FOR idx IN 0..jsonb_array_length(old->'provenance'->'events')-1 LOOP
     IF old->'provenance'->'events'->idx IS DISTINCT FROM r->'provenance'->'events'->idx THEN RAISE EXCEPTION 'PROVENANCE_NOT_APPEND_ONLY'; END IF;
    END LOOP;
   END IF;
  END LOOP;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(combined) x GROUP BY x->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'DUPLICATE_ID'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(combined) x WHERE x->>'status'='active' GROUP BY x->>'lineageId' HAVING count(*)>1) THEN RAISE EXCEPTION 'LINEAGE_ALREADY_ACTIVE'; END IF;
 UPDATE public.oasis_pools SET records=combined,version=version+1,updated_at=now() WHERE id=p.id;
 RETURN public.oasis_snapshot(CASE WHEN c='' THEN 'read' ELSE needed END);
END $$;
REVOKE ALL ON FUNCTION public.oasis_commit(bigint,jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oasis_commit(bigint,jsonb,text) TO authenticated;