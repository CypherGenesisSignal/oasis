import { DetailsSection } from "@/components/memory/details-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import {
  MEMORY_TYPES,
  MEMORY_VISIBILITIES,
  type MemoryRecord,
  type MemoryScope,
  type MemoryType,
  type MemoryVisibility,
} from "@/lib/memory/types";
import type { MemoryDraftInput } from "@/lib/memory/validation";
import { useState } from "react";

export interface DraftFormValue {
  title: string;
  content: string;
  type: MemoryType;
  scopeKind: MemoryScope["kind"];
  scopeRef: string;
  tags: string;
  sourceConfidence: number;
  visibility: MemoryVisibility;
}

export function toFormValue(record?: MemoryRecord): DraftFormValue {
  if (!record) {
    return {
      title: "",
      content: "",
      type: "fact",
      scopeKind: "personal",
      scopeRef: "",
      tags: "",
      sourceConfidence: 0.9,
      visibility: "local-only",
    };
  }
  return {
    title: record.title,
    content: record.content,
    type: record.type,
    scopeKind: record.scope.kind,
    scopeRef:
      record.scope.kind === "project"
        ? record.scope.projectId
        : record.scope.kind === "conversation"
          ? record.scope.conversationId
          : "",
    tags: record.tags.join(", "),
    sourceConfidence: record.sourceConfidence,
    visibility: record.visibility,
  };
}

export function toDraft(value: DraftFormValue): MemoryDraftInput {
  const scope: MemoryScope =
    value.scopeKind === "project"
      ? { kind: "project", projectId: value.scopeRef.trim() || "default" }
      : value.scopeKind === "conversation"
        ? { kind: "conversation", conversationId: value.scopeRef.trim() || "default" }
        : { kind: "personal" };

  return {
    title: value.title.trim(),
    content: value.content.trim(),
    type: value.type,
    scope,
    tags: value.tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    sourceConfidence: value.sourceConfidence,
    visibility: value.visibility,
  };
}

export function MemoryForm({
  value,
  onChange,
}: {
  value: DraftFormValue;
  onChange: (next: DraftFormValue) => void;
}) {
  const set = (patch: Partial<DraftFormValue>) => onChange({ ...value, ...patch });

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="mem-title">Title</Label>
        <Input
          id="mem-title"
          value={value.title}
          onChange={(event) => set({ title: event.target.value })}
          placeholder="Short, recallable label"
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="mem-content">Content</Label>
        <Textarea
          id="mem-content"
          rows={5}
          value={value.content}
          onChange={(event) => set({ content: event.target.value })}
          placeholder="The claim itself, stated plainly."
          className="font-mono text-sm"
        />
      </div>

      <DetailsSection label="Advanced options" hint="type, privacy, scope, confidence">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>Type</Label>
            <Select value={value.type} onValueChange={(next) => set({ type: next as MemoryType })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEMORY_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label>Privacy</Label>
            <Select
              value={value.visibility}
              onValueChange={(next) => set({ visibility: next as MemoryVisibility })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEMORY_VISIBILITIES.map((visibility) => (
                  <SelectItem key={visibility} value={visibility}>
                    {visibility}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {value.visibility === "externally-shareable" ? (
              <p className="text-xs text-muted-foreground">
                Connected clients see a memory only when every version in its history is shareable.
                If an older version is private, use Share full history on the memory afterwards.
              </p>
            ) : null}
          </div>

          <div className="grid gap-1.5">
            <Label>Scope</Label>
            <Select
              value={value.scopeKind}
              onValueChange={(next) => set({ scopeKind: next as MemoryScope["kind"] })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="personal">personal</SelectItem>
                <SelectItem value="project">project</SelectItem>
                <SelectItem value="conversation">conversation</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="mem-scope-ref">
              {value.scopeKind === "conversation" ? "Conversation id" : "Project id"}
            </Label>
            <Input
              id="mem-scope-ref"
              value={value.scopeRef}
              disabled={value.scopeKind === "personal"}
              onChange={(event) => set({ scopeRef: event.target.value })}
              placeholder={value.scopeKind === "personal" ? "n/a" : "identifier"}
            />
          </div>
        </div>

        <div className="grid gap-2">
          <Label>
            Source confidence{" "}
            <span className="font-mono text-xs text-muted-foreground">
              {value.sourceConfidence.toFixed(2)}
            </span>
          </Label>
          <Slider
            value={[value.sourceConfidence]}
            min={0}
            max={1}
            step={0.05}
            onValueChange={([next]) => set({ sourceConfidence: next ?? 0 })}
          />
          <p className="text-xs text-muted-foreground">
            Trust in the claim given its source. Separate from the retrieval score computed at recall.
          </p>
        </div>
      </DetailsSection>
    </div>
  );
}

export function useDraftForm(initial?: MemoryRecord) {
  const [value, setValue] = useState<DraftFormValue>(() => toFormValue(initial));
  const reset = (record?: MemoryRecord) => setValue(toFormValue(record));
  const valid = value.title.trim().length > 0 && value.content.trim().length > 0;
  return { value, setValue, reset, valid };
}

export function FormActions({
  onCancel,
  onSubmit,
  submitLabel,
  disabled,
}: {
  onCancel: () => void;
  onSubmit: () => void;
  submitLabel: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button onClick={onSubmit} disabled={disabled}>
        {submitLabel}
      </Button>
    </div>
  );
}
