import { useEffect, useRef } from 'react'
import { useTaskStore } from '@/store/taskStore'
import { get_task_status, list_tasks } from '@/services/note.ts'
import toast from 'react-hot-toast'

export const useTaskPolling = (interval = 3000) => {
  const tasks = useTaskStore(state => state.tasks)
  const deletedTaskIds = useTaskStore(state => state.deletedTaskIds)
  const updateTaskContent = useTaskStore(state => state.updateTaskContent)
  const upsertExternalTask = useTaskStore(state => state.upsertExternalTask)

  const tasksRef = useRef(tasks)
  const deletedRef = useRef(deletedTaskIds)
  const syncingRef = useRef(false)
  const initialSyncDoneRef = useRef(false)

  // 每次 tasks 更新，把最新的 tasks 同步进去
  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  useEffect(() => {
    deletedRef.current = deletedTaskIds || []
  }, [deletedTaskIds])

  // 自动同步后端任务（包括 Chrome Extension 发起/完成的笔记）到桌面端「生成历史」
  useEffect(() => {
    const syncExternalTasks = async () => {
      if (syncingRef.current) return
      syncingRef.current = true
      try {
        const res: any = await list_tasks(100)
        const remoteTasks: any[] = res?.tasks || []
        if (!Array.isArray(remoteTasks) || remoteTasks.length === 0) return

        const existingIds = new Set(tasksRef.current.map(t => t.id))
        const deletedIds = new Set(deletedRef.current)
        let newlySyncedCompleted = 0

        for (const rt of remoteTasks) {
          const tid = rt.task_id
          if (!tid || existingIds.has(tid) || deletedIds.has(tid)) continue

          // 跳过已失败的外部孤儿任务，不污染历史列表
          if (rt.status === 'FAILED' || rt.status === 'FAILD') continue

          const baseFormData = {
            video_url: rt.form_data?.video_url || '',
            link: rt.form_data?.link ?? false,
            screenshot: rt.form_data?.screenshot ?? false,
            platform: rt.platform || rt.form_data?.platform || 'bilibili',
            quality: rt.form_data?.quality || 'medium',
            model_name: rt.form_data?.model_name || '',
            provider_id: rt.form_data?.provider_id || '',
            format: rt.form_data?.format || [],
            style: rt.form_data?.style || 'minimal',
            extras: rt.form_data?.extras || '',
          }

          if (rt.status === 'SUCCESS' && rt.has_result) {
            try {
              const detail: any = await get_task_status(tid)
              if (detail?.status === 'SUCCESS' && detail?.result) {
                const { markdown, transcript, audio_meta } = detail.result
                upsertExternalTask({
                  id: tid,
                  status: 'SUCCESS',
                  markdown: [
                    {
                      ver_id: `${tid}-synced`,
                      content: typeof markdown === 'string' ? markdown : '',
                      style: baseFormData.style || '',
                      model_name: baseFormData.model_name || '',
                      created_at: rt.created_at || new Date().toISOString(),
                    },
                  ],
                  transcript: transcript || { full_text: '', language: '', raw: null, segments: [] },
                  audioMeta: audio_meta || {
                    cover_url: rt.cover_url || '',
                    duration: rt.duration || 0,
                    file_path: '',
                    platform: baseFormData.platform,
                    raw_info: null,
                    title: rt.title || '未命名笔记',
                    video_id: rt.video_id || '',
                  },
                  createdAt: rt.created_at || new Date().toISOString(),
                  formData: baseFormData,
                  platform: baseFormData.platform,
                } as any)
                newlySyncedCompleted += 1
              }
            } catch (err) {
              console.warn(`同步已完成任务 ${tid} 详情失败:`, err)
            }
          } else {
            // 进行中的任务直接插入队列，交由下方轮询器实时跟踪直到完成
            upsertExternalTask({
              id: tid,
              status: rt.status || 'PENDING',
              markdown: '',
              transcript: { full_text: '', language: '', raw: null, segments: [] },
              audioMeta: {
                cover_url: rt.cover_url || '',
                duration: rt.duration || 0,
                file_path: '',
                platform: baseFormData.platform,
                raw_info: null,
                title: rt.title || '',
                video_id: rt.video_id || '',
              },
              createdAt: rt.created_at || new Date().toISOString(),
              formData: baseFormData,
              platform: baseFormData.platform,
            } as any)
          }
        }

        if (newlySyncedCompleted > 0 && initialSyncDoneRef.current) {
          toast.success(`已自动同步 ${newlySyncedCompleted} 条来自浏览器扩展的新笔记`)
        }
        initialSyncDoneRef.current = true
      } finally {
        syncingRef.current = false
      }
    }

    // 启动立刻同步一次，并每 5 秒 + 窗口切回前台自动同步
    syncExternalTasks()
    const syncTimer = setInterval(syncExternalTasks, 5000)
    const onFocus = () => syncExternalTasks()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncExternalTasks()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      clearInterval(syncTimer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [upsertExternalTask])

  useEffect(() => {
    const timer = setInterval(async () => {
      const pendingTasks = tasksRef.current.filter(
        task => task.status != 'SUCCESS' && task.status != 'FAILED'
      )

      // 无活跃任务时跳过轮询
      if (pendingTasks.length === 0) return

      for (const task of pendingTasks) {
        try {
          const res = await get_task_status(task.id)
          const { status } = res

          if (status && status !== task.status) {
            if (status === 'SUCCESS') {
              const { markdown, transcript, audio_meta } = res.result
              toast.success('笔记生成成功')
              updateTaskContent(task.id, {
                status,
                markdown,
                transcript,
                audioMeta: audio_meta,
              })
            } else if (status === 'FAILED') {
              updateTaskContent(task.id, { status })
              console.warn(`⚠️ 任务 ${task.id} 失败`)
            } else {
              updateTaskContent(task.id, { status })
            }
          }
        } catch (e) {
          console.error('❌ 任务轮询失败：', e)
          updateTaskContent(task.id, { status: 'FAILED' })
        }
      }
    }, interval)

    return () => clearInterval(timer)
  }, [interval])
}
