CREATE OR REPLACE FUNCTION public.oasis_valid_origin(v jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF v->>'kind' IN ('user','system') THEN RETURN true; END IF;
 IF v->>'kind'='model' THEN RETURN jsonb_typeof(v->'modelId')='string' AND length(v->>'modelId')>0 AND v->>'runtime' IN ('local','cloud','unknown'); END IF;
 IF v->>'kind'='import' THEN RETURN jsonb_typeof(v->'fileName')='string' AND length(v->>'fileName')>0; END IF;
 RETURN false;
END $$;
CREATE OR REPLACE FUNCTION public.oasis_valid_entry(v jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE k text;
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR public.oasis_valid_origin(v->'origin') IS DISTINCT FROM true OR coalesce(v->>'action','') NOT IN ('captured','edited','approved','rejected','forgotten','restored','imported') OR jsonb_typeof(v->'recordedAt') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 PERFORM (v->>'recordedAt')::timestamptz;
 FOREACH k IN ARRAY ARRAY['sourceExcerpt','sourceRef','note'] LOOP IF v ? k AND jsonb_typeof(v->k) IS DISTINCT FROM 'string' THEN RETURN false; END IF; END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION public.oasis_valid_record(v jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE k text; t jsonb; s jsonb;
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['id','lineageId','title','content','type','status','visibility','createdAt','updatedAt'] LOOP IF jsonb_typeof(v->k) IS DISTINCT FROM 'string' THEN RETURN false; END IF; END LOOP;
 IF v->>'id' !~ '^mem_[A-Za-z0-9_-]+$' OR v->>'lineageId' !~ '^lin_[A-Za-z0-9_-]+$' OR length(v->>'title') NOT BETWEEN 1 AND 200 OR length(v->>'content') NOT BETWEEN 1 AND 20000 OR v->>'type' NOT IN ('fact','preference','decision','summary','entity','relationship','note','reference') OR v->>'status' NOT IN ('pending','active','superseded','rejected','forgotten') OR v->>'visibility' NOT IN ('local-only','syncable','externally-shareable') THEN RETURN false; END IF;
 IF jsonb_typeof(v->'sourceConfidence') IS DISTINCT FROM 'number' OR (v->>'sourceConfidence')::numeric NOT BETWEEN 0 AND 1 OR jsonb_typeof(v->'schemaVersion') IS DISTINCT FROM 'number' OR (v->>'schemaVersion')::numeric<>1 THEN RETURN false; END IF;
 IF jsonb_typeof(v->'tags') IS DISTINCT FROM 'array' OR jsonb_array_length(v->'tags')>50 THEN RETURN false; END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(v->'tags') LOOP IF jsonb_typeof(t)<>'string' OR length(t#>>'{}') NOT BETWEEN 1 AND 60 THEN RETURN false; END IF; END LOOP;
 s:=v->'scope';
 IF jsonb_typeof(s) IS DISTINCT FROM 'object' OR coalesce(s->>'kind','') NOT IN ('personal','project','conversation') THEN RETURN false; END IF;
 IF s->>'kind'='project' AND (jsonb_typeof(s->'projectId') IS DISTINCT FROM 'string' OR length(s->>'projectId')<1) THEN RETURN false; END IF;
 IF s->>'kind'='conversation' AND (jsonb_typeof(s->'conversationId') IS DISTINCT FROM 'string' OR length(s->>'conversationId')<1) THEN RETURN false; END IF;
 PERFORM (v->>'createdAt')::timestamptz; PERFORM (v->>'updatedAt')::timestamptz;
 IF v ? 'forgottenAt' THEN IF jsonb_typeof(v->'forgottenAt') IS DISTINCT FROM 'string' THEN RETURN false; END IF; PERFORM (v->>'forgottenAt')::timestamptz; END IF;
 FOREACH k IN ARRAY ARRAY['supersedesId','supersededById','proposedAgainstId'] LOOP IF v ? k AND (jsonb_typeof(v->k) IS DISTINCT FROM 'string' OR v->>k !~ '^mem_[A-Za-z0-9_-]+$') THEN RETURN false; END IF; END LOOP;
 IF v ? 'revision' AND (jsonb_typeof(v->'revision') IS DISTINCT FROM 'number' OR (v->>'revision')::numeric<1 OR (v->>'revision')::numeric<>trunc((v->>'revision')::numeric)) THEN RETURN false; END IF;
 IF v->>'status'='pending' AND (v ? 'revision' OR v ? 'supersedesId' OR v ? 'supersededById') THEN RETURN false; END IF;
 IF v->>'status' IN ('active','superseded') AND NOT(v ? 'revision') THEN RETURN false; END IF;
 IF jsonb_typeof(v->'provenance') IS DISTINCT FROM 'object' OR public.oasis_valid_entry(v->'provenance'->'originating') IS DISTINCT FROM true OR jsonb_typeof(v->'provenance'->'events') IS DISTINCT FROM 'array' OR jsonb_array_length(v->'provenance'->'events')<1 THEN RETURN false; END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(v->'provenance'->'events') LOOP IF public.oasis_valid_entry(t) IS DISTINCT FROM true THEN RETURN false; END IF; END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION public.oasis_validate_pool() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE r jsonb; k text;
BEGIN
 IF jsonb_typeof(NEW.records) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.records)>10000 THEN RAISE EXCEPTION 'INVALID_RECORDS'; END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(NEW.records) LOOP
  IF public.oasis_valid_record(r) IS DISTINCT FROM true THEN RAISE EXCEPTION 'INVALID_RECORD'; END IF;
  FOREACH k IN ARRAY ARRAY['supersedesId','supersededById','proposedAgainstId'] LOOP
   IF r ? k AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.records) b WHERE b->>'id'=r->>k AND b->>'lineageId'=r->>'lineageId') THEN RAISE EXCEPTION 'INVALID_LINEAGE_REFERENCE'; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.records) x WHERE x ? 'revision' GROUP BY x->>'lineageId',x->>'revision' HAVING count(*)>1) THEN RAISE EXCEPTION 'DUPLICATE_REVISION'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER oasis_validate_pool BEFORE INSERT OR UPDATE ON public.oasis_pools FOR EACH ROW EXECUTE FUNCTION public.oasis_validate_pool();
REVOKE ALL ON FUNCTION public.oasis_valid_origin(jsonb), public.oasis_valid_entry(jsonb), public.oasis_valid_record(jsonb), public.oasis_validate_pool() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oasis_valid_origin(jsonb), public.oasis_valid_entry(jsonb), public.oasis_valid_record(jsonb) TO authenticated;