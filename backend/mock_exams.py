import hashlib
import random
from content.mcqs_data import MCQ_MAP, PSEUDOCODE_MCQS, PYTHON_MCQS
from content.problems_data import CODING_PROBLEMS, PROBLEM_MAP

# Sem 1 Mock Pattern across ALL 18 mocks:
# Section A: 20 Python MCQs (20 Marks)
# Section B: 20 Pseudocode Questions (20 Marks)
# Section C: 8 Coding Problems (Write Any 5 x 12 Marks = 60 Marks) -> Total = 100 Marks
MOCK_CATALOG = [
    {"id": "SEM1-01", "series": "sem1", "title": "Sem 1 Mock Exam 1", "subtitle": "Loops, Conditions & Array Iteration", "difficulty": "Easy", "duration_min": 90, "topics": [2, 4], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy", "Moderate"]},
    {"id": "SEM1-02", "series": "sem1", "title": "Sem 1 Mock Exam 2", "subtitle": "Collections & Arrays (Lists, Tuples, Sets, Dicts)", "difficulty": "Easy", "duration_min": 90, "topics": [3, 4, 5], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy", "Moderate"]},
    {"id": "SEM1-03", "series": "sem1", "title": "Sem 1 Mock Exam 3", "subtitle": "Functions, Recursion & Loops", "difficulty": "Medium", "duration_min": 100, "topics": [2, 6], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "SEM1-04", "series": "sem1", "title": "Sem 1 Mock Exam 4", "subtitle": "Collections, Arrays & Functions", "difficulty": "Medium", "duration_min": 100, "topics": [4, 5, 6], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "SEM1-05", "series": "sem1", "title": "Sem 1 Mock Exam 5", "subtitle": "Loops, Collections, Arrays & Functions (Hard)", "difficulty": "Hard", "duration_min": 120, "topics": [2, 3, 4, 5, 6], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
    {"id": "SEM1-06", "series": "sem1", "title": "Sem 1 Mock Exam 6", "subtitle": "Grand Sem 1 Final Simulator", "difficulty": "Hard", "duration_min": 120, "topics": [2, 4, 5, 6, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
    {"id": "MOCK-01", "series": "practice", "title": "Mock 01: Foundations Sprint", "difficulty": "Easy", "duration_min": 90, "topics": [1, 2, 3], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy", "Moderate"]},
    {"id": "MOCK-02", "series": "practice", "title": "Mock 02: Strings, Lists & Dicts", "difficulty": "Easy", "duration_min": 90, "topics": [3, 4, 5], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy"]},
    {"id": "MOCK-03", "series": "practice", "title": "Mock 03: Functions, Files & Pseudo", "difficulty": "Easy", "duration_min": 90, "topics": [6, 9, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy"]},
    {"id": "MOCK-04", "series": "practice", "title": "Mock 04: Sem 1 Basics Warmup", "difficulty": "Easy", "duration_min": 90, "topics": [1, 2, 3, 4, 5, 6], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Easy"]},
    {"id": "MOCK-05", "series": "practice", "title": "Mock 05: Core Topics Mastery", "difficulty": "Medium", "duration_min": 100, "topics": [3, 4, 5, 9], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "MOCK-06", "series": "practice", "title": "Mock 06: OOP, Functions & Files", "difficulty": "Medium", "duration_min": 100, "topics": [6, 7, 9], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "MOCK-07", "series": "practice", "title": "Mock 07: Algorithms & Pseudocode", "difficulty": "Medium", "duration_min": 100, "topics": [2, 4, 6, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "MOCK-08", "series": "practice", "title": "Mock 08: Balanced Full Simulator", "difficulty": "Medium", "duration_min": 100, "topics": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Moderate", "Easy"]},
    {"id": "MOCK-09", "series": "practice", "title": "Mock 09: Problem Solving Hard", "difficulty": "Hard", "duration_min": 120, "topics": [2, 3, 4, 6, 8], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
    {"id": "MOCK-10", "series": "practice", "title": "Mock 10: OOP, Exceptions & Regex", "difficulty": "Hard", "duration_min": 120, "topics": [7, 8, 9], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
    {"id": "MOCK-11", "series": "practice", "title": "Mock 11: Algorithm & Dict Pro", "difficulty": "Hard", "duration_min": 120, "topics": [4, 5, 6, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
    {"id": "MOCK-12", "series": "practice", "title": "Mock 12: Grand Master Final", "difficulty": "Hard", "duration_min": 120, "topics": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "weights": [12] * 8, "coding_policy": "best_of_5", "coding_marks": 60, "preferred_diffs": ["Hard", "Moderate"]},
]

MOCK_MAP = {m["id"]: m for m in MOCK_CATALOG}


def _public_mcq(m: dict) -> dict:
    return {
        "id": m["id"],
        "part": m["part"],
        "topic": m["topic"],
        "q": m["q"],
        "options": m["options"],
    }


def generate_mock_paper(mock_id: str, student_seed: int, round_no: int = 1) -> dict:
    spec = MOCK_MAP.get(mock_id)
    if not spec:
        raise ValueError("Mock exam not found")

    seed_bytes = hashlib.sha256(f"{mock_id}:{student_seed}:{round_no}".encode("utf-8")).digest()
    rng = random.Random(int.from_bytes(seed_bytes[:8], "big"))

    topics = set(spec["topics"])

    # Section A: exact 20 Python MCQs (1 mark each = 20 marks)
    sem1_focus = {1, 2, 3, 4, 5, 6}
    mcq_primary = [m for m in PYTHON_MCQS if m["part"] in topics]
    mcq_secondary = [m for m in PYTHON_MCQS if m["part"] not in topics and m["part"] in sem1_focus]
    mcq_extra = [m for m in PYTHON_MCQS if m["part"] not in topics and m["part"] not in sem1_focus]
    rng.shuffle(mcq_primary)
    rng.shuffle(mcq_secondary)
    rng.shuffle(mcq_extra)
    selected_mcqs = (mcq_primary + mcq_secondary + mcq_extra)[:20]
    rng.shuffle(selected_mcqs)

    # Section B: exact 20 Pseudocode Questions (1 mark each = 20 marks)
    pseudo_pool = list(PSEUDOCODE_MCQS)
    rng.shuffle(pseudo_pool)
    selected_pseudo = pseudo_pool[:20]

    # Section C: 8 Coding problems (Write Any 5 x 12 Marks = 60 Marks)
    weights = spec["weights"]
    pref_diffs = spec["preferred_diffs"]
    primary_probs = [p for p in CODING_PROBLEMS if p["part"] in topics and p["difficulty"] in pref_diffs]
    fallback_probs = [p for p in CODING_PROBLEMS if p["part"] in topics and p not in primary_probs]
    global_fallback = [p for p in CODING_PROBLEMS if p not in primary_probs and p not in fallback_probs]
    rng.shuffle(primary_probs)
    rng.shuffle(fallback_probs)
    rng.shuffle(global_fallback)
    pool = primary_probs + fallback_probs + global_fallback
    chosen_probs = pool[:len(weights)]

    coding_items = []
    for prob, w in zip(chosen_probs, weights):
        samples = [
            {"label": tc["label"], "stdin": tc["stdin"], "expected": tc["expected"]}
            for tc in prob["test_cases"] if tc.get("is_sample", True)
        ]
        coding_items.append({
            "id": prob["id"],
            "part": prob["part"],
            "part_title": prob["part_title"],
            "difficulty": prob["difficulty"],
            "exam_marks": w,
            "title": prob["title"],
            "prompt": prob["prompt"],
            "input_format": prob["input_format"],
            "constraints": prob["constraints"],
            "output_format": prob["output_format"],
            "starter_code": "# start cooking here\n",
            "samples": samples,
            "hidden_count": sum(1 for tc in prob["test_cases"] if not tc.get("is_sample", True)),
        })

    coding_marks = int(spec.get("coding_marks", 60))
    return {
        "mock_id": spec["id"],
        "series": spec.get("series", "practice"),
        "coding_policy": spec.get("coding_policy", "best_of_5"),
        "title": spec["title"],
        "difficulty": spec["difficulty"],
        "duration_min": spec["duration_min"],
        "round_no": round_no,
        "mcq_marks": 20,
        "pseudo_marks": 20,
        "coding_marks": coding_marks,
        "total_marks": 20 + 20 + coding_marks,
        "mcqs": [_public_mcq(m) for m in selected_mcqs],
        "pseudocode": [_public_mcq(m) for m in selected_pseudo],
        "coding": coding_items,
    }