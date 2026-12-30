import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1])
for o in bpy.data.objects:
    print(o.name,o.type,o.matrix_world.to_scale(),o.dimensions, len(o.data.vertices) if o.type=='MESH' else '', [m.name for m in o.data.materials] if o.type=='MESH' else '')
    if o.type=='ARMATURE':
        for b in o.data.bones:
            if any(k in b.name for k in ('Arm','Hand','Finger','Clav','Spine')) : print(' ',b.name, [round(x,3) for x in (o.matrix_world@b.head_local)], [round(x,3) for x in (o.matrix_world@b.tail_local)])
