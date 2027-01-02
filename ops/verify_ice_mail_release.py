"""Check the deployed Step11 module and its bindings without exposing configuration."""
import hashlib
import json
import sys
from email.parser import BytesParser
from email.policy import default
from pathlib import Path

# Exact readback of abc108f0b after CSV enrolment, Actions run 50628885686.
BASE_MODULE = "865fcfaf3d87ab969679e4d5df0a6cf790cbc38fffda79da707bd6f1334228d4"
# As in csv-enrolment-readback.yml, verify the new CSV flag separately.
BASE_BINDINGS = "40be1485b1530be4e8800c780d4f4fc1f82b154e9860126ae64b3bc9b8dddd86"
ENTRY = "index-step11-year6-catalogue-boundary.js"
PRESERVED = (
    "CSV_ENROLMENT_REVIEW_REQUIRED", "CSV_SUBJECT_ENROLMENT_ENABLE",
    "/api/v1/admin/registrations/", "REVIEW_REQUIRED_OR_RECORD_CHANGED",
    "/api/v1/admin/students/transfer-batch", "TRANSFER_JOURNAL_COMPLETION_PENDING",
    "/api/v1/quiz-bridge/redeem", "/api/v1/admin/lesson-releases/confirm",
    "replace-resource-consistency-v1", "trial-runtime-access-v2",
    "maths-equivalent-navigation-final-v8-owner-fast-home", "PDF_FILENAME_INVALID",
)
ICE = (
    "Please print the ICE Sheets (In-Class Exercises)",
    "Please leave them blank", "There are no ICE Sheets to print for this lesson.",
    "If your child used any ICE Sheets", "Remarks must say whether ICE Sheets are to be printed.",
)


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def decode(headers, body):
    # Only the decoded JS is stable across independently generated multipart boundaries.
    import re
    types = re.findall(rb"(?im)^content-type:\s*([^\r\n]+)", headers)
    require(types, "Missing live Content-Type")
    message = BytesParser(policy=default).parsebytes(
        b"Content-Type: " + types[-1].strip() + b"\r\nMIME-Version: 1.0\r\n\r\n" + body
    )
    parts = list(message.iter_parts())
    require(len(parts) == 1, "Unexpected module count")
    part = parts[0]
    name = part.get_filename() or part.get_param("name", header="content-disposition") or part.get_param("name")
    require(name == ENTRY, "Unexpected Worker entrypoint")
    module = part.get_payload(decode=True)
    require(module, "Missing JavaScript payload")
    return module


def binding_digest(settings):
    require(settings.get("success") is True, "Failed to read settings")
    result = settings["result"]
    require(result["compatibility_date"] == "2026-08-20", "Compatibility date drift")
    bindings = sorted(result["bindings"], key=lambda x: x["name"])
    by_name = {b["name"]: b for b in bindings}
    require(len(by_name) == len(bindings), "Duplicate bindings")
    require(by_name["CSV_SUBJECT_ENROLMENT_ENABLE"].get("text") == "true", "CSV enrolment disabled")
    require(by_name["CSV_SUBJECT_ENROLMENT_ENABLE"]["type"] == "plain_text", "CSV binding type")
    require(by_name["PARENT_EMAIL_TEST_TO"].get("text") == "", "Expected parent email live mode")
    require({"DB", "EMAIL", "STUDENTS_KV", "LESSONS_KV", "READ_MODELS_KV", "MATERIALS_R2",
             "ADMIN_IMPORT_SESSION_SECRET", "QUIZ_BRIDGE_SECRET"} <= by_name.keys(), "Missing shared binding")
    safe = [{"name": b["name"], "type": b["type"]} if b["type"] == "secret_text" else b for b in bindings]

    def digest(values):
        return hashlib.sha256(json.dumps(values, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

    require(digest([b for b in safe if b["name"] != "CSV_SUBJECT_ENROLMENT_ENABLE"]) == BASE_BINDINGS,
            "Shared binding drift")
    return digest(safe)


def check(stage, root):
    require(stage in ("before", "after"), "Unknown stage")
    candidate = (root / "build" / ENTRY).read_bytes()
    live = decode((root / "headers").read_bytes(), (root / "module").read_bytes())
    settings_sha = binding_digest(json.loads((root / "settings").read_bytes()))
    for marker in PRESERVED:
        require(marker.encode() in live and marker.encode() in candidate, "Lost capability: " + marker)
    for marker in ICE:
        require(marker.encode() in candidate, "Missing ICE text: " + marker)
    sha = hashlib.sha256(live).hexdigest()
    print(f"{stage.upper()}_MODULE_SHA256={sha}")
    print(f"{stage.upper()}_BINDINGS_SHA256={settings_sha}")
    if stage == "before":
        require(live == candidate or sha == BASE_MODULE, "Unexpected live Worker. No deployment permitted.")
        (root / "baseline").write_text(settings_sha)
        (root / "action").write_text("verify" if live == candidate else "deploy")
    else:
        require((root / "baseline").read_text() == settings_sha, "Bindings changed after release")
        require(live == candidate, "Live code does not match the tested build")
        print("ICE_EXACT_LIVE_MODULE_AND_ALL_BINDINGS_PASS")


if __name__ == "__main__":
    check(sys.argv[1], Path(sys.argv[2]))
